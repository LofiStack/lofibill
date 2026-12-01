import type { UserTable } from "./types/user.table.js";

/** Every table, keyed by its Postgres name. Add a line here for each new `types/*.table.ts`. */
export interface Database {
  user: UserTable;
}
