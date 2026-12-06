const client = process.env.PHASE2D_PRISMA_CLIENT;
if (!client) {
  throw new Error('PHASE2D_PRISMA_CLIENT is required');
}

module.exports = {
  moduleFileExtensions: ['js', 'json', 'ts'],
  rootDir: '..',
  testRegex: 'test/phase2d-acceptance.spec.ts$',
  transform: {
    '^.+\\.(t|j)s$': [
      'ts-jest',
      { diagnostics: false, isolatedModules: true },
    ],
  },
  testEnvironment: 'node',
  maxWorkers: 1,
  moduleNameMapper: {
    '^@prisma/client$': client.replace(/\\/g, '/'),
  },
};
