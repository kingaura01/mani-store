# MANI STORE — Mani ke liye Guide (Roman Urdu)

## Admin Panel kaisy kholein
1. Store ki website par jayein aur upar **Admin** par click karein (ya address ke akhir mein `/admin` likhein).
2. **Pehli dafa:** aap se admin password banane ko kaha jayega — lamba aur mushkil password rakhein aur yaad rakhein. Ye password sirf ek dafa banta hai.
3. **Agli dafa:** wahi password likh kar Login karein.

## Product / Service kaisy add karein
1. Admin Panel mein **Products** wale hisse mein jayein.
2. Naam, Category, Price (Rs.) aur Description likhein.
3. **Type chunein:**
   - **AUTO** — buyer ko cheez payment approve hotay hi screen par mil jati hai. Is ke liye stock add karna lazmi hai (neeche dekhein).
   - **MANUAL** — ye service hai jo aap khud deliver karenge. Buyer ko sirf "Order confirmed" nazar aata hai.
4. **Save Product** dabayein. Product foran store par nazar aane lagega.
5. Product badalna ho to list mein **Edit**, hatana ho to **Delete**.

## Stock kaisy add karein (sirf AUTO products)
1. **Stock** wale hisse mein product chunein.
2. Box mein har line mein ek deliverable likhein — ek line sirf ek buyer ko jati hai. Ek sath bohat si lines paste kar sakte hain:
   ```
   CODE-001
   CODE-002
   CODE-003
   ```
3. **Add Stock** dabayein. **View Stock** se dekh sakte hain kitna bacha aur kya bik gaya.

## Order kaisy approve karein
1. Buyer Easypaisa number (Settings mein jo number hai) par payment bhejta hai aur website par apni **TID** deta hai.
2. **Orders** wale hisse mein naya order **PENDING** nazar aayega.
3. Pehle apni Easypaisa app mein wo TID check karein — payment asal mein ayi hai ya nahi.
   - Payment mil gayi → **Approve** dabayein. AUTO product ki stock line usi waqt buyer ko us ke Track Order page par nazar aa jayegi. MANUAL par buyer ko "confirmed" nazar aayega.
   - Payment nahi mili → **Reject** kar dein (note likh sakte hain, buyer ko nazar aayega).
4. Buyer apna order **Track Order** page par Order ID aur apne phone number se check karta hai.

> **Sach ye hai:** Easypaisa personal account par payment ka koi auto-pata nahi chalta. TID verify karna admin (aap) ka kaam hai — website jhooti "auto verification" ka dawa nahi karti.

## Support messages kaisy parhein aur jawab dein
1. Buyer store ke **Support** page se apna masla likh kar bhejta hai — usay ek **Ticket number** (maslan `SUP-XXXXXXXX`) mil jata hai.
2. Admin Panel mein neeche **🎧 Support Messages** wala hissa kholein. Tamam tickets wahan nazar aate hain — naye sab se upar, aur jo abhi **OPEN** hain wo highlighted hain.
3. Kisi ticket par **Open** dabayein — buyer ka message aur poori conversation khul jayegi.
4. Neeche box mein apna jawab likh kar **Send Reply** dabayein.
   - Aap ka jawab buyer ko us ke **Track Order** page par — Order ID aur phone number likhne par — usi conversation mein nazar aayega. Buyer wahi se aap ko dobara reply bhi kar sakta hai.
   - Buyer dobara reply kare to resolved ticket khud **OPEN** ho jata hai.
5. Masla hal ho jaye to **Mark Resolved** dabayein. Dobara kholna ho to **Reopen** hai.
6. Har reply aur har resolved/reopen **Activity Log** mein bhi record hota hai.

> Buyer ko jawab hamesha isi panel se dein — is tarah poori guftagu ek jagah rehti hai aur buyer ko bhi Track Order page par sab kuch nazar aata hai.

## Buyer ka item kho jaye to? (History se claim)
Agar koi customer kahe **"mera item kho gaya"** ya **"delivery wali screen network ki wajah se band ho gayi thi"** to ghabrayein nahi — usay bas ye keh dein:

1. Store ke **History** page par jayein (upar menu mein **History** hai).
2. Wahi phone / WhatsApp number likhein jo order karte waqt diya tha — us ke **tamam orders** (purane aur naye) wahan nazar aa jayenge.
3. Apne approved order ke samne **View / Copy** dabayein, aur **Order ID** (jo list mein usi order ke samne likha hai) dobara likhein — item nazar aa jayega.
4. **📋 Copy Item** button se item copy karke sambhal lein.

Aur ye bhi note karein:
- Checkout par Easypaisa number ke sath bhi **📋 Copy** button hai, taake buyer number ghalat type na kare.
- Item sirf usi buyer ko milta hai jis ka **phone number aur Order ID dono match** karein — koi doosra banda kisi aur ka item history se nahi le sakta.
- To customer ko seedha ye ek jumla keh dein: **"Store ke History page par apna wahi number likhein jo order karte waqt diya tha, apna item wahan se dobara copy kar lein."**

## Settings
- **Store Settings** mein store ka naam, Easypaisa number, account title aur support WhatsApp number kabhi bhi badal sakte hain.

## 🔐 Security — ye lazmi parhein
- Password **kisi ko na dein** — na dost ko, na customer ko. Jo password janta hai, wo poori store chala sakta hai.
- **Activity Log** (panel ke neeche) waqt par dekhte rahein. Wahan har login, har product/stock ki tabdeeli aur har order ka faisla waqt aur IP ke sath record hota hai. **Koi harkat jo aap ne nahi ki, wahan foran nazar aa jayegi.**
- Ghalat password 5 dafa likhne par login 15 minute ke liye band ho jata hai — ye ghusne ki koshishon se bachata hai.
- Zara sa bhi shak ho to:
  1. **Security** hisse mein **Log Out All Sessions** dabayein (baqi sab devices se panel band ho jayega).
  2. Phir wahi se **password change** kar dein.
- Password bhool jayein to store ke data mein se admin reset karwana parega — is liye password kahin mehfooz likh kar rakhein.
