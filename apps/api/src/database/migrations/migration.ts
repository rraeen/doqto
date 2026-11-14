import { type Connection } from 'mongoose';

/** What the app knows at startup that a migration may need (read from config, never from the environment). */
export interface MigrationContext {
  /** True when PROVIDER_MODE is demo: rows a migration creates are then marked as demo data. */
  isDemo: boolean;
}

/** A startup migration. `up` must be idempotent: it may run again after a crash mid-way. */
export interface Migration {
  /** Unique, sortable: `NNNN-short-name`. Recorded in the `migrations` collection once applied. */
  name: string;
  up(connection: Connection, context?: MigrationContext): Promise<void>;
}

/** Builds a migration that creates the indexes declared on the given models' schemas. */
export function indexMigration(name: string, modelNames: string[]): Migration {
  return {
    name,
    async up(connection) {
      for (const modelName of modelNames) {
        // createIndexes only adds missing indexes; it never drops one.
        await connection.model(modelName).createIndexes();
      }
    },
  };
}
