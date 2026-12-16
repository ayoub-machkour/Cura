/**
 * Pré-réservation de créneau via Redis (verrou à durée de vie limitée).
 *
 * Valeur stockée : "<ownerId>|<token>", clé : "slot-hold:<slotId>"
 * Une seule pré-réservation par compte : "slot-hold-owner:<ownerId>" retient le créneau tenu, et en
 * prendre un autre libère le précédent (sinon un seul compte bloquerait tout l'agenda).
 * Les opérations "lire puis écrire" passent par des scripts Lua, exécutés
 * atomiquement par Redis : pas de fenêtre de course entre GET et SET/DEL.
 */
import { randomBytes } from 'node:crypto';
import type { Redis } from 'ioredis';
import type { SlotHold, SlotHoldStore } from './booking.ports';

const key = (slotId: string) => `slot-hold:${slotId}`;
const ownerKey = (ownerId: string) => `slot-hold-owner:${ownerId}`;
const SEP = '|';

/**
 * Pose le verrou s'il est libre. S'il appartient déjà au même patient, on prolonge
 * son TTL et on renvoie le jeton existant (re-sélection idempotente).
 * KEYS : 1 = créneau visé, 2 = créneau tenu par ce compte, 3 = clé de ce créneau précédent.
 * ARGV : 1 = valeur candidate, 2 = TTL (ms), 3 = ownerId, 4 = créneau précédent lu avant l'appel.
 * Retour : la valeur détenue ; false si un autre patient le tient ; 0 si le créneau précédent a
 * changé entre-temps (requête concurrente du même compte) : l'appelant recommence.
 */
const ACQUIRE_LUA = `
if (redis.call('GET', KEYS[2]) or '') ~= ARGV[4] then
  return 0
end
local mine = ARGV[3] .. '${SEP}'
local current = redis.call('GET', KEYS[1])
if current and string.sub(current, 1, string.len(mine)) ~= mine then
  return false
end
if ARGV[4] ~= '' and KEYS[3] ~= KEYS[1] then
  local previous = redis.call('GET', KEYS[3])
  if previous and string.sub(previous, 1, string.len(mine)) == mine then
    redis.call('DEL', KEYS[3])
  end
end
redis.call('SET', KEYS[2], ARGV[5], 'PX', ARGV[2])
if current then
  redis.call('PEXPIRE', KEYS[1], ARGV[2])
  return current
end
redis.call('SET', KEYS[1], ARGV[1], 'PX', ARGV[2])
return ARGV[1]
`;

/** Ne supprime que si le verrou appartient toujours à l'appelant (compare-and-delete). */
const RELEASE_LUA = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
end
return 0
`;

function parse(value: string, ttlMs: number, now: number): SlotHold | null {
  const idx = value.indexOf(SEP);
  if (idx <= 0) return null;
  return {
    ownerId: value.slice(0, idx),
    token: value.slice(idx + 1),
    expiresAt: new Date(now + Math.max(ttlMs, 0)),
  };
}

export class RedisSlotHoldStore implements SlotHoldStore {
  constructor(private readonly redis: Redis) {}

  async acquire(slotId: string, ownerId: string, ttlMs: number): Promise<SlotHold | null> {
    const candidate = `${ownerId}${SEP}${randomBytes(24).toString('base64url')}`;
    for (let attempt = 0; attempt < 5; attempt++) {
      const previous = (await this.redis.get(ownerKey(ownerId))) ?? '';
      const result = (await this.redis.eval(
        ACQUIRE_LUA,
        3,
        key(slotId),
        ownerKey(ownerId),
        key(previous || slotId),
        candidate,
        String(ttlMs),
        ownerId,
        previous,
        slotId,
      )) as string | number | null;
      if (result === 0) continue;
      return typeof result === 'string' ? parse(result, ttlMs, Date.now()) : null;
    }
    return null;
  }

  async getHolder(slotId: string): Promise<SlotHold | null> {
    const [[, value], [, pttl]] = (await this.redis
      .multi()
      .get(key(slotId))
      .pttl(key(slotId))
      .exec()) as [[null, string | null], [null, number]];
    return value ? parse(value, pttl, Date.now()) : null;
  }

  async release(slotId: string, ownerId: string, token: string): Promise<void> {
    await this.redis.eval(RELEASE_LUA, 1, key(slotId), `${ownerId}${SEP}${token}`);
  }

  async heldByOthers(slotIds: readonly string[], ownerId: string): Promise<Set<string>> {
    if (slotIds.length === 0) return new Set();
    const values = await this.redis.mget(...slotIds.map(key));
    const held = new Set<string>();
    values.forEach((value, i) => {
      const slotId = slotIds[i];
      if (value && slotId && !value.startsWith(`${ownerId}${SEP}`)) held.add(slotId);
    });
    return held;
  }
}
