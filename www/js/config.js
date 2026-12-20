// Production API address. Leave empty when the website and API are served from the same server.
// The phone apps need the full address, e.g. "https://checkforge-api.onrender.com". Set it, then run: npx cap sync
window.CF_API_URL = "https://checkforge.onrender.com";

// Ads for the free plan. These are Google's official TEST ids — replace with your own from admob.google.com
// (and android/app/src/main/AndroidManifest.xml -> com.google.android.gms.ads.APPLICATION_ID) before release, then set testing: false.
// Website ads: paste your AdSense publisher id (ca-pub-...) and ad slot id to replace the built-in Evil Genius Mode promo.
window.CF_ADS = {
  androidBannerId: "ca-app-pub-3940256099942544/9214589741",
  testing: true,
  adsenseClient: "",
  adsenseSlot: "",
};

// "standard" for the public app. scripts/build-owner.sh builds a private "owner" edition with everything unlocked and no ads.
window.CF_EDITION = window.CF_EDITION || "standard";
