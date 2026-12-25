import { migrate } from "../src/db/migrate.ts";
import { createPool } from "../src/db/pool.ts";
import { seed } from "../src/db/seed.ts";
import { seedTestLogins } from "../src/db/test-logins.ts";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is not set. Copy .env.example to .env.");

const pool = createPool(databaseUrl);
try {
  const applied = await migrate(pool);
  console.log(applied.length > 0 ? `Applied ${applied.join(", ")}` : "Schema is up to date");
  const counts = await seed(pool);
  console.log(`Loaded ${counts.restaurants} restaurants and ${counts.dishes} dishes`);
  console.log(`Reset ${await seedTestLogins(pool)} test logins`);
} finally {
  await pool.end();
}
