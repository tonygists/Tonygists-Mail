import { initializeApp } from "firebase/app";
import { getAuth, GoogleAuthProvider, signOut as firebaseSignOut } from "firebase/auth";
import firebaseConfig from "../firebase-applet-config.json";

const app = initializeApp({
  apiKey: firebaseConfig.apiKey,
  authDomain: firebaseConfig.authDomain,
  projectId: firebaseConfig.projectId,
  storageBucket: firebaseConfig.storageBucket,
  messagingSenderId: firebaseConfig.messagingSenderId,
  appId: firebaseConfig.appId,
});

export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
export const signOut = (authInstance = auth) => firebaseSignOut(authInstance);

// Keep existing local database adapter mocks as requested, 
// just export the real auth and provider
export { 
  db, 
  collection, 
  doc, 
  query, 
  where, 
  orderBy, 
  limit, 
  startAfter, 
  setLogLevel, 
  getDoc, 
  getDocs, 
  setDoc, 
  addDoc, 
  updateDoc, 
  deleteDoc, 
  onSnapshot, 
  writeBatch 
} from "./firebase_mock_db";
