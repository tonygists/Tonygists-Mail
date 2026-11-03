const http = require('http');

const payload = JSON.stringify({
  data: {
    id: "re_123456",
    email_id: "re_123456",
    to: "test@tonygistsmail.com",
    from: "sender@example.com",
    subject: "Test email",
    html: "<p>Hello World</p>",
    text: "Hello World"
  }
});

const req = http.request({
  hostname: 'localhost',
  port: 3000,
  path: '/api/mail/webhook',
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(payload)
  }
}, (res) => {
  let body = '';
  res.on('data', chunk => body += chunk);
  res.on('end', () => console.log('Response:', res.statusCode, body));
});

req.on('error', e => console.error(e));
req.write(payload);
req.end();
