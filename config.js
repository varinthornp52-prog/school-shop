import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyCDg-SZRzrixyBD2U6M0EdqBgjYbnzzpHc",
  authDomain: "my-school-shop.firebaseapp.com",
  projectId: "my-school-shop",
  storageBucket: "my-school-shop.firebasestorage.app",
  messagingSenderId: "298464744164",
  appId: "1:298464744164:web:b446baa47237a128cb92f1"
};

// วาง User UID แอดมินของคุณ (ตัวเดียวกับที่ใส่ใน Firestore Rules)
export const ADMIN_UID = "JjXGjD1gLndpotVzEp8Alh0kI5v2";

const fbApp = initializeApp(firebaseConfig);
export const auth = getAuth(fbApp);
export const db = getFirestore(fbApp);