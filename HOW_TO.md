# MANI STORE — Mani ke liye Guide (Roman Urdu)

## Admin Panel kaisy kholein
1. **Admin ka link site par kahin nahi hai** — na upar menu mein, na neeche. Ye jaan boojh kar hai, taake aam visitor ko pata hi na chale ke panel kahan hai.
2. Panel kholne ke liye browser ke address bar mein store ke address ke akhir mein khud **`/admin`** likhein — maslan `store.manimode.site/admin` — aur Enter karein.
3. **Pehli dafa:** aap se admin password banane ko kaha jayega — lamba aur mushkil password rakhein aur yaad rakhein. Ye password sirf ek dafa banta hai.
4. **Agli dafa:** wahi password likh kar Login karein.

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

## 💰 Wallet system — customer accounts aur fund

Store par ab do tareeqay hain khareedne ke:
- **Guest tareeqa (purana):** baghair account ke Easypaisa TID de kar order — jaisa pehle tha, bilkul waisa hi.
- **Wallet tareeqa (naya):** customer **account** bana kar wallet mein paisa jama karta hai, phir balance se foran khareedta hai — har dafa TID likhne ki zaroorat nahi.

### Customer account kaisy banta hai
1. Customer **Login** page par **Create Account** se apna naam, phone number aur password deta hai. **Phone number hi us ki pehchan hai** — ek number par ek hi account banta hai.
2. Password ghalat 5 dafa likhne par login 15 minute band ho jata hai (bilkul admin wali hifazat).

### Add Fund — paisa wallet mein kaisy aata hai
1. Customer apne **My Account** page par **Add Fund** hisse mein jata hai.
2. Wo pehle aap ke Easypaisa number par payment bhejta hai, phir website par **amount + TID** submit karta hai — ek **request** ban jati hai jo **PENDING** rehti hai. Is waqt us ke wallet mein paisa **nahi** aata.
3. Aap Admin Panel ke **💰 Wallet Requests** hisse mein wo request dekhte hain.
4. Pehle apni **Easypaisa app mein wo TID check karein** — payment asal mein ayi hai ya nahi:
   - Ayi hai → **Approve** dabayein. Paisa **usi waqt** customer ke wallet mein chala jayega aur us ke ledger mein entry ban jayegi.
   - Nahi ayi → **Reject** kar dein. Wallet mein kuch nahi jayega.
5. Ek TID sirf **ek dafa** istemal ho sakti hai — system duplicate TID khud rok deta hai.

> Yahan bhi wahi sach hai: personal Easypaisa par payment ka auto-pata nahi chalta. TID verify karna aap ka kaam hai — Approve se pehle hamesha app mein check karein.

### Wallet se khareed
- Customer kisi bhi product par **Buy Now → Wallet Se Buy Karein** dabata hai (ya apne Account page ki Services list se).
- Balance price se zyada ya barabar ho to paisa foran kat jata hai: **AUTO** product ki delivery usi waqt screen par mil jati hai, **MANUAL** service ka order confirm ho jata hai aur aap usay apne tareeqay se deliver karte hain.
- Balance kam ho to saaf error aata hai — "Add Fund karein" — aur paisa nahi katta.
- Customer apna balance store ke upar menu mein bhi har waqt dekh sakta hai (💰 Rs. X).

### Refund
- Wallet se bana hua order agar aap **Orders** mein **Cancel** karein (ya pending ho to Reject/Cancel), to **paisa khud-ba-khud customer ke wallet mein wapas** chala jata hai aur ledger mein **"Refund"** ki entry ban jati hai. Aap ko alag se kuch nahi karna.
- Note: AUTO product deliver ho chuka ho to cancel par paisa wapas ho jata hai, magar **deliver ki gayi stock line wapas stock mein nahi aati** (customer usay dekh chuka hota hai).
- Guest (TID wale) orders is auto-refund mein shamil nahi — un ka paisa aap khud Easypaisa se wapas bhejte hain.

### Customers ki list aur Block
- Panel ke **👥 Customers** hisse mein har registered customer ka naam, number, balance, orders ki tadaad aur join date nazar aati hai.
- Koi customer ghalat harkat kare (maslan jhooti TIDein bhejna) to **Block** kar dein — wo login nahi kar sakega aur us ki mojooda sessions foran band ho jayengi. **Unblock** se wapas khul jata hai.
- Har top-up approval, refund aur block **Activity Log** mein bhi record hota hai.

### Customer ko kya kehna hai
- Fund wala customer phas jaye to ye keh dein: **"My Account page par Add Fund mein pehle Easypaisa par payment bhejein, phir amount aur TID likh dein — main verify karke approve kar dunga, paisa aap ke wallet mein aa jayega."**
- Wallet se khareeda hua item kho jaye to wo **My Account → Mere Orders → View / Copy** se khud wapas copy kar sakta hai — bilkul History wale tareeqay ki tarah.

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
