import { connect } from 'node:net';
import process from 'node:process';

const port = Number(process.argv[2]);

connect(port, 'localhost')
  .on('connect', () => {
    console.error(
      `Port ${port} is already in use, maybe by another checkout's server.\n` +
        `Set E2E_PORT to a free port. To see whose server it is, run: lsof -i :${port}\n` +
        `If it is this checkout's own and you want to test against it, set E2E_REUSE=1.`
    );
    process.exit(1);
  })
  .on('error', () => {});
