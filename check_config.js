async function run() {
  try {
    const tokenRes = await fetch("http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token", {
      headers: { "Metadata-Flavor": "Google" }
    });
    const { access_token } = await tokenRes.json();
    
    // We want to check config of the Firebase project "tonygists-mail"
    const firebaseProjectId = "tonygists-mail";
    
    const url = `https://identitytoolkit.googleapis.com/v2/projects/${firebaseProjectId}/config`;
    const res = await fetch(url, {
      headers: {
        "Authorization": `Bearer ${access_token}`
      }
    });
    console.log("Config response status:", res.status);
    const data = await res.json();
    console.log("Config response data:", JSON.stringify(data, null, 2));
  } catch (err) {
    console.error("Error:", err);
  }
}
run();
