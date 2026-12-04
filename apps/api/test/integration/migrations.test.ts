import { cp, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Migrator } from '../../src/infra/db/migrator';

const MIGRATIONS = resolve(__dirname, '../../../../packages/db/migrations');
let pool: Pool;

beforeAll(() => {
  pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
});
afterAll(async () => pool.end());

describe('migrations', () => {
  it('toutes les migrations sont appliquées sur la base de test', async () => {
    const status = await new Migrator(pool, MIGRATIONS).status();
    expect(status.length).toBeGreaterThan(0);
    expect(status.every((m) => m.applied)).toBe(true);
  });

  it('chaque migration a son script de retour arrière', async () => {
    const files = await readdir(MIGRATIONS);
    const ups = files.filter((f) => f.endsWith('.up.sql'));
    for (const up of ups) expect(files).toContain(up.replace('.up.sql', '.down.sql'));
  });

  it('down puis up : la dernière migration est réversible', async () => {
    const migrator = new Migrator(pool, MIGRATIONS);
    const [undone] = await migrator.down(1);
    expect(undone).toBeDefined();
    expect((await migrator.status()).find((m) => m.version === undone)?.applied).toBe(false);
    expect(await migrator.up()).toEqual([undone]);
  });

  it('0013 profil santé : les anciennes listes deviennent des éléments structurés, et reviennent au retour arrière', async () => {
    const migrator = new Migrator(pool, MIGRATIONS);
    // Les migrations suivantes (0014…) sont retirées puis réappliquées avec elle.
    const versions = (await migrator.status()).map((m) => m.version).sort();
    const fromV13 = versions.slice(versions.indexOf('0013'));
    expect(await migrator.down(fromV13.length)).toEqual([...fromV13].reverse());
    const { rows } = await pool.query(
      `INSERT INTO patients (first_name, last_name, birth_date, phone) VALUES ('Migration', 'Test', '1980-01-01', '+212600000777') RETURNING id`,
    );
    const id: string = rows[0].id;
    try {
      await pool.query(
        `INSERT INTO patient_medical_profiles (patient_id, allergies, chronic_conditions, current_medications, past_surgeries)
         VALUES ($1, ARRAY['Pénicilline', 'Lait'], ARRAY['Asthme'], ARRAY['Ventoline'], ARRAY['Appendicectomie'])`,
        [id],
      );
      expect(await migrator.up()).toEqual(fromV13);
      const entries = await pool.query(`SELECT kind, label, status FROM health_entries WHERE patient_id = $1 ORDER BY kind, created_at`, [id]);
      expect(entries.rows).toEqual([
        { kind: 'allergy', label: 'Pénicilline', status: null },
        { kind: 'allergy', label: 'Lait', status: null },
        { kind: 'condition', label: 'Asthme', status: 'active' },
        { kind: 'medication', label: 'Ventoline', status: null },
        { kind: 'surgery', label: 'Appendicectomie', status: null },
      ]);

      await migrator.down(fromV13.length);
      const back = await pool.query(`SELECT allergies, chronic_conditions, current_medications, past_surgeries FROM patient_medical_profiles WHERE patient_id = $1`, [id]);
      expect(back.rows[0]).toEqual({ allergies: ['Pénicilline', 'Lait'], chronic_conditions: ['Asthme'], current_medications: ['Ventoline'], past_surgeries: ['Appendicectomie'] });
    } finally {
      await migrator.up();
      await pool.query(`DELETE FROM health_entries WHERE patient_id = $1`, [id]);
      await pool.query(`DELETE FROM patient_medical_profiles WHERE patient_id = $1`, [id]);
      await pool.query(`DELETE FROM patients WHERE id = $1`, [id]);
    }
  });

  it('corriger un COMMENTAIRE d’une migration appliquée est accepté (le SQL exécuté est identique)', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cura-migrations-'));
    try {
      await cp(MIGRATIONS, dir, { recursive: true });
      const first = (await readdir(dir)).find((f) => f.endsWith('.up.sql'))!;
      const sql = await readFile(join(dir, first), 'utf8');
      // Commentaires ajoutés, espaces de fin de ligne et CRLF : rien qui soit exécuté.
      await writeFile(join(dir, first), `-- Commentaire réécrit.\n${sql.replace(/\n/g, '  \r\n')}\n   -- Autre note.\n`);
      await expect(new Migrator(pool, dir).up()).resolves.toEqual([]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('refuse d’exécuter si une migration appliquée a été modifiée', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cura-migrations-'));
    try {
      await cp(MIGRATIONS, dir, { recursive: true });
      const first = (await readdir(dir)).find((f) => f.endsWith('.up.sql'))!;
      await writeFile(join(dir, first), '-- modifié après coup\nSELECT 1;');
      await expect(new Migrator(pool, dir).up()).rejects.toThrow(/modifiée après application/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
