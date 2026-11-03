import { initializeApp } from "firebase/app";
import { getFirestore, collection, orderBy, limit, query, getDocs } from "firebase/firestore";
import fs from "fs";
import path from "path";

async function run() {
  const firebaseConfigPath = path.join(process.cwd(), "firebase-applet-config.json");
  const firebaseConfig = JSON.parse(fs.readFileSync(firebaseConfigPath, "utf8"));

  const app = initializeApp(firebaseConfig);
  const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);

  console.log("=== LATEST EMAILS ===");
  const emailsSnap = await getDocs(query(collection(db, "emails"), orderBy("timestamp", "desc"), limit(5)));
  if (emailsSnap.empty) {
    console.log("No emails found.");
  } else {
    emailsSnap.forEach(doc => {
      const data = doc.data();
      console.log(`Email ID: ${doc.id}`);
      console.log(`  Subject: ${data.subject}`);
      console.log(`  From: ${data.from}`);
      console.log(`  To: ${data.to}`);
      console.log(`  Folder: ${data.folder}`);
      console.log("-----------------------------------------");
    });
  }

  console.log("\n=== LATEST MAILBOXES ===");
  const mbSnap = await getDocs(collection(db, "mailboxes"));
  if (mbSnap.empty) {
    console.log("No mailboxes found.");
  } else {
    mbSnap.forEach(doc => {
      console.log(`Mailbox ID: ${doc.id}, Data: ${JSON.stringify(doc.data())}`);
    });
  }
}

run().catch(console.error);
