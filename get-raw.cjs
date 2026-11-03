const fs = require('fs');
const d = JSON.parse(fs.readFileSync('farewell-doc.json', 'utf8'));
fs.writeFileSync('farewell-raw.json', d.rawMime || d.rawSource);
