/** @type {import('jest').Config} */
module.exports = {
  testEnvironment: "<rootDir>/jest.env.cjs",
  rootDir: ".",
  testMatch: ["<rootDir>/src/**/*.test.{ts,tsx}"],
  moduleNameMapper: {
    "^@/(.*)$": "<rootDir>/src/$1",
  },
  transform: {
    "^.+\\.tsx?$": [
      "../node_modules/ts-jest",
      {
        tsconfig: {
          target: "ES2020",
          module: "commonjs",
          moduleResolution: "node",
          jsx: "react-jsx",
          esModuleInterop: true,
          strict: true,
          paths: {
            "@/*": ["./src/*"],
          },
        },
      },
    ],
  },
};
