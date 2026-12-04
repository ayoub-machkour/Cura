import type { Pool } from 'pg';
import type { DoctorProfileDto, UpdateDoctorProfileRequest } from '@cura/shared';
import type { Db } from '../../infra/db/transaction';

type ProfileFields = Omit<DoctorProfileDto, 'doctorId' | 'firstName' | 'lastName' | 'specialty'>;

/** Profil public du médecin (doctor_profiles) et son parcours (doctor_credentials). */
export class DoctorProfileRepository {
  constructor(private readonly pool: Pool) {}

  async find(doctorId: string, db: Db = this.pool): Promise<ProfileFields | null> {
    const { rows } = await db.query<{
      bio: string | null;
      languages: ProfileFields['languages'];
      insurances: ProfileFields['insurances'];
      address: string | null;
      city: string | null;
      access: string | null;
      phone: string | null;
      latitude: string | null;
      longitude: string | null;
      updatedAt: Date;
    }>(
      `SELECT bio, languages, insurances, cabinet_address AS address, cabinet_city AS city, cabinet_access AS access,
              cabinet_phone AS phone, latitude::text, longitude::text, updated_at AS "updatedAt"
         FROM doctor_profiles WHERE doctor_id = $1`,
      [doctorId],
    );
    const p = rows[0];
    if (!p) return null;
    const { rows: credentials } = await db.query<ProfileFields['credentials'][number]>(
      `SELECT kind, title, institution, start_year AS "startYear", end_year AS "endYear"
         FROM doctor_credentials WHERE doctor_id = $1 ORDER BY position`,
      [doctorId],
    );
    return {
      bio: p.bio,
      languages: p.languages,
      insurances: p.insurances,
      credentials,
      cabinet: {
        address: p.address,
        city: p.city,
        accessInfo: p.access,
        phone: p.phone,
        location: p.latitude !== null && p.longitude !== null ? { latitude: Number(p.latitude), longitude: Number(p.longitude) } : null,
      },
      updatedAt: p.updatedAt.toISOString(),
    };
  }

  /** Remplace tout le profil (formulaire complet), parcours compris, dans la transaction donnée. */
  async save(doctorId: string, input: UpdateDoctorProfileRequest, db: Db): Promise<void> {
    const { cabinet: c } = input;
    await db.query(
      `INSERT INTO doctor_profiles (doctor_id, bio, languages, insurances, cabinet_address, cabinet_city, cabinet_access,
                                    cabinet_phone, latitude, longitude)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       ON CONFLICT (doctor_id) DO UPDATE SET
         bio = EXCLUDED.bio, languages = EXCLUDED.languages, insurances = EXCLUDED.insurances,
         cabinet_address = EXCLUDED.cabinet_address, cabinet_city = EXCLUDED.cabinet_city,
         cabinet_access = EXCLUDED.cabinet_access, cabinet_phone = EXCLUDED.cabinet_phone,
         latitude = EXCLUDED.latitude, longitude = EXCLUDED.longitude`,
      [
        doctorId,
        input.bio,
        input.languages,
        input.insurances,
        c.address,
        c.city,
        c.accessInfo,
        c.phone,
        c.location?.latitude ?? null,
        c.location?.longitude ?? null,
      ],
    );
    await db.query(`DELETE FROM doctor_credentials WHERE doctor_id = $1`, [doctorId]);
    for (const [position, cr] of input.credentials.entries()) {
      await db.query(
        `INSERT INTO doctor_credentials (doctor_id, position, kind, title, institution, start_year, end_year)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [doctorId, position, cr.kind, cr.title, cr.institution, cr.startYear, cr.endYear],
      );
    }
  }
}
