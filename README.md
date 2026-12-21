# 💬 FLL Team Chat — Ekip İletişim & WebRTC Toplantı Platformu

**Developed by [@kozmonot20](https://github.com/kozmonot20) • [Kozmo Space](https://github.com)**  
*FIRST LEGO League (FLL) ve öğrenci teknoloji takımları için geliştirilmiş; veritabanı gerektirmeyen, tamamen RAM tabanlı, yüksek güvenlikli ekip sohbet ve sesli/görüntülü görüşme uygulaması.*

🌐 **Canlı Demo / Live App:** [fll-team-chat.onrender.com](https://fll-team-chat.onrender.com/)

---

## ✨ Öne Çıkan Özellikler

* **📊 Canlı Bellek & Kota Göstergesi (Herkese Açık):** Sunucudaki kalan mesaj kapasitesi (`2.000`), dosya depolama alanı (`16 MB`), çevrimiçi üye sayısı (`8`) ve aktif kanal (`30`) limitlerini anlık ilerleme çubuğu üzerinden takip etme.
* **🎡 Haftalık Şans Çarkı (Weekly Spin Wheel):** Tüm takım üyelerinin haftada 1 kez çevirebileceği; **ekstra mesaj/dosya gönderme hakları**, **özel neon/altın isim rozetleri**, **takım konfetisi** ve **FLL motivasyon ödülleri** kazandıran etkileşimli çark sistemi.
* **🔍 Gelişmiş Mesajlaşma & Arama:** Sohbet geçmişinde anlık kelime/kişi arama, mesajlara alıntı yaparak yanıtlama (Reply) ve hızlı emoji tepkileri (`👍`, `❤️`, `🚀`, `😂`).
* **📁 Görsel Önizleme & Dosya Paylaşımı:** Sohbete gönderilen görseller (`PNG`, `JPG`, `WEBP`) için sohbet içi canlı önizleme ve diğer dosyalar için hızlı indirme desteği.
* **🎙️ WebRTC Sesli & Görüntülü Görüşme:** Express, Socket.IO ve PeerJS altyapısı ile iki adet çok katılımlı toplantı odası, birebir özel aramalar, mikrofon/kamera kontrolü ve ekran paylaşımı.
* **🛠️ Gelişmiş Grup & Yönetici Paneli:** Konu açıklamalı metin/sesli grup oluşturma, silinen gruplardan otomatik `#general` yönlendirmesi, üye şifre sıfırlama ve takım ayarları yönetimi.
* **🔒 Veritabanı Yok & Yüksek Güvenlik:** Tüm hesaplar, şifreler (`crypto.scrypt` + `salt` ile hashlenmiş) ve mesajlar yalnızca sunucu RAM'inde tutulur; servis yeniden başlatıldığında tüm veriler otomatik sıfırlanır.

---

## 🚀 Yerel Kurulum (Run Locally)

Projeyi kendi bilgisayarınızda çalıştırmak için:

```bash
git clone https://github.com
cd fll-team-chat
npm install
npm start
```

Tarayıcınızda **`http://localhost:3000`** adresini açın.  
* **Varsayılan Takım Şifresi:** `1234` (Değiştirmek için `ROOM_PASSWORD` ortam değişkenini ayarlayın).
* **Yönetici Girişi:** `ADMIN_PASSWORD` ortam değişkenini tanımlayıp `admin` kullanıcı adıyla giriş yapın.

---

## ☁️ Render Üzerinde Yayınlama (Deploy to Render)

1. Bu repodan Render üzerinde yeni bir **Web Service** oluşturun.
2. Render otomatik olarak `npm install` ve `npm start` komutlarını algılayacaktır; harici veritabanı veya ayrı bir sinyal sunucusu gerekmez.
3. Takımı davet etmeden önce Render panelinden **Environment Variables** kısmına `ADMIN_PASSWORD` ve `ROOM_PASSWORD` değerlerini ekleyin.
4. Mikrofon, kamera ve ekran paylaşımı izinleri için Render'ın sağladığı **HTTPS** bağlantısını kullanın.

---

## 📄 Lisans & Geliştirici

* **Geliştirici / Lead Developer:** [@kozmonot20](https://github.com/kozmonot20) — [Kozmo Space](https://github.com)
* **Lisans:** [GNU General Public License v3.0 (GPL-3.0)](LICENSE)
