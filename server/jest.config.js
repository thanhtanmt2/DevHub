// Kiểm thử hai lớp: unit (hàm nghiệp vụ, không cần cơ sở dữ liệu) và api (gọi API thật qua Supertest trên cơ sở dữ liệu devhub_test).
const common = {
  testEnvironment: 'node',
  setupFiles: ['<rootDir>/test/setup/env.js'],
  clearMocks: true,
};

module.exports = {
  projects: [
    { ...common, displayName: 'unit', testMatch: ['<rootDir>/test/unit/**/*.test.js'] },
    {
      ...common,
      displayName: 'api',
      testMatch: ['<rootDir>/test/api/**/*.test.js'],
      globalSetup: '<rootDir>/test/setup/globalSetup.js',
      setupFilesAfterEnv: ['<rootDir>/test/setup/api.js'],
    },
  ],
  testTimeout: 30000,
  coverageDirectory: 'coverage',
  // Phần lõi = nơi chứa quy tắc nghiệp vụ. models và routes chỉ là khai báo, luôn chạy khi nạp máy chủ,
  // tính vào sẽ làm độ phủ đẹp hơn thực tế nên không tính.
  collectCoverageFrom: ['src/controllers/**/*.js', 'src/middleware/**/*.js', 'src/utils/**/*.js'],
  coverageThreshold: { global: { lines: 50 } }, // dưới 50% thì lệnh test:coverage báo lỗi
  coverageReporters: ['text', 'text-summary', 'lcov', 'json-summary'],
};
