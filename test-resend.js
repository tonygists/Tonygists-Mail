const emailId = "8f61d21b-511b-45b3-b1a3-7bb6771ad025";
const key = process.env.RESEND_API_KEY_TONYGISTSMAIL;

async function run() {
  const resp = await fetch(`https://api.resend.com/emails/receiving/${emailId}`, {
    method: "GET",
    headers: { "Authorization": `Bearer ${key}`, "Accept": "application/json" }
  });
  console.log("Receiving endpoint status:", resp.status);
  if (resp.ok) console.log(await resp.json());
  else console.log(await resp.text());
  
  const resp2 = await fetch(`https://api.resend.com/emails/${emailId}`, {
    method: "GET",
    headers: { "Authorization": `Bearer ${key}`, "Accept": "application/json" }
  });
  console.log("Standard endpoint status:", resp2.status);
  if (resp2.ok) console.log(await resp2.json());
  else console.log(await resp2.text());
}
run();
