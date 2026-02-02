const fs = require("fs");
const path = require("path");
const { pool } = require("./db");

async function runMigrations() {
  const client = await pool.connect();

  try {
    console.log("Starting migrations...");

    // Удаляем старые таблицы если они есть
    await client.query("DROP TABLE IF EXISTS timers CASCADE");
    await client.query("DROP TABLE IF EXISTS sessions CASCADE");
    await client.query("DROP TABLE IF EXISTS users CASCADE");

    // Читаем файл миграции
    const migrationPath = path.join(__dirname, "migrations", "001_create_tables.sql");
    const sql = fs.readFileSync(migrationPath, "utf8");

    // Выполняем SQL
    await client.query(sql);
    console.log("Migrations completed successfully!");
  } catch (error) {
    console.error("Migration failed:", error.message);
    throw error;
  } finally {
    client.release();
  }
}

// Если файл запущен напрямую
if (require.main === module) {
  runMigrations()
    .then(() => {
      console.log("Migrations script finished");
      process.exit(0);
    })
    .catch((error) => {
      console.error("Migrations script failed:", error.message);
      process.exit(1);
    });
}

module.exports = runMigrations;
