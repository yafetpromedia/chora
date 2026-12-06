module.exports = {
  moduleFileExtensions: ['js', 'json', 'ts'],
  rootDir: '..',
  testRegex: 'test/phase2g3-payroll-lock.spec.ts$',
  transform: {
    '^.+\\.(t|j)s$': ['ts-jest', { diagnostics: false, isolatedModules: true }],
  },
  testEnvironment: 'node',
  maxWorkers: 1,
  testTimeout: 60000,
};
