// Chạy một lần trước toàn bộ bài kiểm thử: tạo cơ sở dữ liệu kiểm thử (nếu chưa có) và dựng lại bảng trống.
require('./env');
const { Client } = require('pg');

// Ràng buộc có trên cơ sở dữ liệu thật (do các tệp migrate_*.cjs thêm) nhưng không khai báo trong models
const EXTRA_CONSTRAINTS = [
  'ALTER TABLE tasks ADD FOREIGN KEY (column_id) REFERENCES workspace_columns(id) ON DELETE SET NULL',
  'CREATE UNIQUE INDEX ON forum_reports (post_id, reporter_id)',
  'CREATE UNIQUE INDEX ON saved_candidates (user_id, candidate_profile_id)',
];

module.exports = async () => {
  const { DB_HOST: host, DB_PORT: port, DB_USER: user, DB_PASSWORD: password, DB_NAME: name } = process.env;

  const admin = new Client({ host, port, user, password, database: 'postgres' });
  await admin.connect();
  const { rowCount } = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
  if (!rowCount) await admin.query(`CREATE DATABASE "${name}"`);
  await admin.end();

  const { sequelize, Role } = require('../../src/models');
  await sequelize.sync({ force: true });
  for (const sql of EXTRA_CONSTRAINTS) await sequelize.query(sql);
  await Role.bulkCreate(['ADMIN', 'EMPLOYER', 'CANDIDATE'].map((r) => ({ name: r })));
  await sequelize.close();
};
