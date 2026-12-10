const fs = require('node:fs');
const path = require('node:path');

const source = path.resolve(__dirname, '../../frontend/dist');
const destination = path.resolve(__dirname, '../renderer');

if (!fs.existsSync(path.join(source, 'index.html'))) {
  console.error('Frontend build output is missing. Run the frontend build first.');
  process.exit(1);
}

fs.rmSync(destination, { recursive: true, force: true });
fs.cpSync(source, destination, { recursive: true });
console.log('Copied offline renderer assets into desktop/renderer.');
