async function run() {
  try {
    const res = await fetch("http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token", {
      headers: { "Metadata-Flavor": "Google" }
    });
    const data = await res.json();
    console.log("Token response keys:", Object.keys(data));
    console.log("Token prefix:", data.access_token ? data.access_token.substring(0, 10) + "..." : "none");
    
    // Now let's try to query the identity toolkit API to see if we can get authorized domains for the project
    // Let's get the project ID
    const projectRes = await fetch("http://metadata.google.internal/computeMetadata/v1/project/project-id", {
      headers: { "Metadata-Flavor": "Google" }
    });
    const projectId = await projectRes.text();
    console.log("Project ID:", projectId);
  } catch (err) {
    console.error("Error fetching metadata:", err);
  }
}
run();
