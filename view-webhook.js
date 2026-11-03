import { initializeApp } from "firebase/app";
import { getFirestore, collection, query, orderBy, limit, getDocs } from "firebase/firestore";
import fs from "fs";
import path from "path";

async function run() {
  const firebaseConfigPath = path.join(process.cwd(), "firebase-applet-config.json");
  const firebaseConfig = JSON.parse(fs.readFileSync(firebaseConfigPath, "utf8"));

  const firebaseApp = initializeApp(firebaseConfig);
  const db = getFirestore(firebaseApp, firebaseConfig.firestoreDatabaseId);

  const logsSnap = await getDocs(query(collection(db, "inbound_webhook_logs"), orderBy("timestamp", "desc"), limit(3)));
  logsSnap.forEach(docObj => {
    const data = docObj.data();
    console.log(`Log ID: ${docObj.id}`);
    console.log(JSON.stringify(data, null, 2));
    console.log("=========================================\n");
  });
}

run().catch(console.error);
