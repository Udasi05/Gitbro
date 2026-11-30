export const ExitCode = {
  USAGE: 2,
  STATE: 3,
  NETWORK: 4,
  INTERNAL: 5,
};

export function fatal(message, code = ExitCode.INTERNAL) {
  console.error(message);
  process.exit(code);
}
