HomePanel Website 2.0 — accounts and remote access for HomePanel 3.1
==================================================================
This is a real account-based dashboard, with a Supabase backend that YOU set up.
The original local-only phone remote still works in HomePanel. The new cloud
website works anywhere with an internet connection after setup. It does not
need an incoming connection to the laptop or router port forwarding.

FIRST: CREATE THE CLOUD PROJECT (one time)
1. Go to https://supabase.com/dashboard and create a project in your own
   organization. You can start with the Free plan. Keep your database password
   private; HomePanel does NOT need it.
2. Open SQL Editor > New query. Open the included setup.sql in Notepad,
   copy ALL of it, paste into the editor and click Run.
   It creates the two HomePanel tables, account-isolation (RLS) policies, and
   functions for registering a display and sending/claiming commands.
3. In the Supabase project settings, find the Project URL and API keys.
   Copy the HTTPS project URL (https://YOUR-PROJECT.supabase.co) and the
   PUBLIC publishable key (sb_publishable_...) or legacy anon key.
   Never use or share a service_role, sb_secret_ key, database password
   or management API token.
4. Under Authentication, enable the email/password provider and allow signup.
   Keep email confirmation enabled. Under Authentication > URL Configuration,
   set Site URL and add the exact Redirect URL for your GitHub Pages website:
   https://YOUR-NAME.github.io/homepanel/
   Use your actual repository name. The default Supabase email service is
   for testing and normally only sends to addresses belonging to the project
   organization/team. For your personal account, use that email. For other
   users, configure custom SMTP in Supabase before enabling their signups.
   See https://supabase.com/docs/guides/auth/auth-smtp

SECOND: UPDATE GITHUB PAGES
1. Extract this ZIP. Edit cloud-config.js in Notepad. Set url to your
   project URL and publishableKey to your PUBLIC key, keeping the quotation marks.
   Example (not actual values):
   window.HP_CONFIG = {
     url: "https://your-project.supabase.co",
     publishableKey: "sb_publishable_your_public_key"
   };
   These two public values are safe to put in your website. Never use a secret key.
   Alternatively, leave them blank and enter these details on the website's
   initial project setup screen. That only configures the current browser.
2. In your existing GitHub Pages repository, upload and commit these files
   at the root (replacing older versions):
     index.html, style.css, app.js, cloud-config.js, manifest.json,
     app-icon-192.png, app-icon-512.png, apple-touch-icon.png
   Do not upload your laptop configuration or passwords. setup.sql is for the
   Supabase SQL Editor, not a script to run from GitHub Pages.
3. Open your deployed Pages URL on your phone. Choose Create an account,
   enter your email and a password and confirm your email if prompted.
   Then sign in. You should initially see "No linked displays yet."

THIRD: LINK THE LAPTOP
1. Close the old HomePanel display and server. Install HomePanel 3.1 and
   run Setup.bat (if dependencies need updating) and Start.bat.
2. Press F2, scroll to HomePanel account. Paste the SAME Supabase project
   URL and PUBLIC key. Enter your website account email/password and a display
   name. Select Remember this sign-in securely on Windows if desired.
   Click Sign in & link laptop. The linked laptop should appear on the website
   automatically in about 5-15 seconds after a successful sync.
3. The cloud website does not need the local phone server (P) enabled.
   Keep the HomePanel laptop running with Internet access and prevent sleep
   if you want to control it when away. Enable-AutoStart.bat is optional.
   Cloud sign-in uses Windows DPAPI-protected session storage if remembered;
   no account password is saved.
4. Open the Home, Devices, Media or Security phone tabs. Speaker, light
   and display status come from that laptop, not from Google Home directly.
   Govee light control only works if its LAN connection is working.

SECURITY & LIMITATIONS
- The website is not connected to a cloud project until YOU configure it.
  Real cloud Auth, SQL and end-to-end Windows/device testing are not verified
  in this build. The software was checked with simulated API/DOM responses;
  real mobile-browser rendering still needs verification.
- The cloud service receives display, speaker, light and camera STATUS,
  account identity, and commands. It receives no camera footage, camera pairing
  code, home IPs, microphone audio, local YouTube API key, or Wi-Fi password.
- Camera opening from the cloud is disabled until explicitly allowed on
  the laptop in HomePanel account settings, and that permission resets on
  restart. The existing PC Camera Companion is unchanged and must be open.
  The phone never streams camera footage in this release.
- Sign-out on the laptop stops cloud commands and tries to remove the display
  from the account. If internet is down it will show offline in the website.
  Sign-out on a phone does not stop the laptop's connection.
- Supabase's free service may have quotas and inactivity pausing; no uptime
  guarantee. Do not depend on this project as a professional security system.
- Website account creation/reset/SMTP administration is your Supabase project's
  responsibility. Password reset is not in the HomePanel UI yet.
- Local-only phone remote and local webcam features are unchanged.
- The dashboard polls rather than using a continuously open socket. Device
  commands generally arrive within a few seconds; stale commands expire
  instead of repeating after the laptop reconnects. Acknowledgement means
  the command was delivered to the device/display logic, not proof that a
  physical device completed it.
