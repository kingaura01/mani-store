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
   - **FILE** — ek digital file (PDF/ZIP waghera) jo buyer payment approve hone ke baad khud download karta hai. Is ki tafseel neeche "FILE products" mein hai.
4. **Save Product** dabayein. Product foran store par nazar aane lagega.
5. Product badalna ho to list mein **Edit**, hatana ho to **Delete**.

## Product ki tasveer (Image) aur ⭐ Featured
1. Product form mein **Product Image** ke do tareeqay hain: kisi image ka **URL** likh dein, ya **Upload** se apne phone/computer se tasveer chunein (PNG/JPG/WEBP/GIF, **max 2 MB**). Upload karte hi preview nazar aata hai — phir **Save Product** dabana na bhoolein.
2. Tasveer store ke card par aur product ki detail (card par click karne se khulne wali) screen par dikhti hai.
3. **⭐ Featured** wala tick lagayein to product store ke sab se upar alag **"⭐ Featured"** hisse mein aata hai — apni sab se achi cheezon ke liye istemal karein.
4. Har card par **🔥 sold** ki tadaad bhi dikhti hai — ye hamesha **asal approved orders** se khud gini jati hai, aap ko kuch nahi karna.

## FILE products — file wali delivery
1. Product banate waqt Type = **FILE** chunein.
2. Form mein neeche **Deliverable File** wala hissa khul jayega — wahan apni file upload karein (PDF, ZIP, RAR, TXT, EPUB, MP3, MP4, PNG, JPG, DOCX — **max 8 MB**).
3. **Quantity** likh sakte hain (file kitni dafa bikegi) — **khali chhor dein to unlimited** bikegi.
4. **Save Product** dabayein. (File badalni ho to product **Edit** karke nayi file upload kar dein.)
5. Buyer payment karega, aap order **Approve** karenge — buyer ko apne **Track Order** page (guest) ya **My Account** (account wala) par **⬇️ Download** button milega.
6. **Hifazat:** file ka koi public link nahi banta. Download sirf usi buyer ko milta hai jis ka order approved ho aur jis ka phone number + Order ID match kare (ya jo apne account se login ho). Koi aur us link se file nahi le sakta.

## 🎟️ Coupon codes — discount dena
1. Admin Panel ke **🎟️ Coupon Codes** hisse mein code likhein (maslan `SAVE25`), type chunein — **Percent (%)** ya **Fixed Rs.** — aur value likhein.
2. Chahein to coupon **sirf ek product** ke liye rakhein, ya **poori store** ke liye. **Usage limit** (kitni dafa chalega) aur **expiry date** bhi rakh sakte hain — khali = unlimited / kabhi expire nahi.
3. **Create Coupon** dabayein. List mein har coupon ka **used count** nazar aata hai; **Band Karein** se coupon foran band, **Delete** se khatam.
4. Buyer checkout (guest TID ya wallet) par code likh kar **Apply** dabata hai — discount wahi nazar aata hai aur order mein hamesha ke liye record ho jata hai (Orders list mein 🎟️ ke sath dikhta hai).
5. **Usage kab gina jata hai:** guest order par aap ke **Approve** karne par; wallet purchase par **usi waqt** (kyunke wallet ki khareed foran final hoti hai). Pending/rejected order par usage nahi gina jata.

## 📢 Announcement bar — offer/news ki patti
1. **Store Settings** mein **Announcement bar** wale khane mein apna message likhein (maslan: "Eid Sale — SAVE25 se 25% off!") aur **Save Settings** dabayein.
2. Message store ke **har public page ke sab se upar** ek rangeen patti mein nazar aayega.
3. Offer khatam ho to khana **khali** karke Save kar dein — patti gayab ho jayegi.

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

## Buyer ka item kho jaye to? (Account / Track Order se claim)
Agar koi customer kahe **"mera item kho gaya"** ya **"delivery wali screen network ki wajah se band ho gayi thi"** to ghabrayein nahi:

- **Account wala customer:** wo **My Account** page par login kare — us ke **Mere Orders** mein har order ki delivery **View / Copy** se dobara copy ho jati hai, aur FILE product ki file **Download** button se dobara mil jati hai. **Ab saari history sirf account ke andar hai** — purana phone-number wala History page band ho chuka hai (`/history` likhne par bhi banda seedha My Account par chala jata hai).
- **Guest (bina account) customer:** wo **Track Order** page par apna **Order ID + phone number** likhe — approved order ki delivery wahi nazar aati hai aur **📋 Copy Item** se copy ho jati hai; FILE product ka **Download** button bhi wahi milta hai.

Aur ye bhi note karein:
- Checkout par Easypaisa number ke sath bhi **📋 Copy** button hai, taake buyer number ghalat type na kare.
- Item/download sirf usi buyer ko milta hai jis ka **phone number aur Order ID dono match** karein (ya jo apne account se login ho) — koi doosra banda kisi aur ka item nahi le sakta.
- To customer ko seedha ye keh dein: **"Track Order page par apna Order ID aur number likhein, delivery wahan se dobara copy kar lein — ya apne account mein login kar lein, saare orders wahan hain."**

## 💰 Wallet system — customer accounts aur fund

Store par ab do tareeqay hain khareedne ke:
- **Guest tareeqa (purana):** baghair account ke Easypaisa TID de kar order — jaisa pehle tha, bilkul waisa hi.
- **Wallet tareeqa (naya):** customer **account** bana kar wallet mein paisa jama karta hai, phir balance se foran khareedta hai — har dafa TID likhne ki zaroorat nahi.

### Customer account kaisy banta hai
1. Customer **Login** page par **Create Account** se apna naam, phone number aur password deta hai. **Phone number hi us ki pehchan hai** — ek number par ek hi account banta hai.
2. Password ghalat 5 dafa likhne par login 15 minute band ho jata hai (bilkul admin wali hifazat).

### Add Fund — paisa wallet mein kaisy aata hai
1. Customer apne **My Account** page par **Add Fund** hisse mein jata hai.
2. Wo pehle aap ke Easypaisa number par payment bhejta hai, phir website par **teen cheezein** submit karta hai: **Amount + TID + apna Easypaisa Account Name** (jis naam se payment bheji) — ek **request** ban jati hai jo **PENDING** rehti hai. Is waqt us ke wallet mein paisa **nahi** aata.
3. Aap Admin Panel ke **💰 Wallet Requests** hisse mein wo request dekhte hain — wahan **Sender (Easypaisa Name)** alag column mein nazar aata hai.
4. Pehle apni **Easypaisa app mein wo TID aur naam check karein** — payment asal mein ayi hai ya nahi, aur bhejne wale ka naam wahi hai jo request mein likha hai:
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
- Fund wala customer phas jaye to ye keh dein: **"My Account page par Add Fund mein pehle Easypaisa par payment bhejein, phir amount, TID aur apna Easypaisa account name likh dein — main verify karke approve kar dunga, paisa aap ke wallet mein aa jayega."**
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
