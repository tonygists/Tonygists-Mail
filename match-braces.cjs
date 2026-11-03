const fs = require('fs');

const code = fs.readFileSync('server.ts', 'utf8');
const lines = code.split('\n');

const stack = [];

lines.forEach((line, index) => {
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '{') stack.push(index + 1);
    if (line[i] === '}') {
      if (stack.length > 0) stack.pop();
      else console.log(`Extra closing brace at line ${index + 1}`);
    }
  }
});

if (stack.length > 0) {
  console.log("Unmatched opening braces at lines: ", stack);
}
