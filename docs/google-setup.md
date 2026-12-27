# Making your own Google setup

You only need this if the app says it has no Google sign-in of its own, or if you would rather sign in through a Google project that is
yours. It is free and takes about ten minutes. Google moves these pages around now and then; the names are what to look for.

1. Open [console.cloud.google.com](https://console.cloud.google.com) with the Google account you want to own the project. At the top, choose
   **New project**, name it (for example "Voice Agent"), and make sure it is the one selected.
2. **Turn on what the app reads.** Search the page for **Google Calendar API** and press **Enable**. For email, do the same with **Gmail API**.
3. **Say what the app is.** Open **Google Auth Platform** (older pages call it "OAuth consent screen") and press **Get started**. Give a name and your
   email address, and choose **External**.
4. **Say what it may ask for.** Under **Data access**, press **Add or remove scopes** and add:
   - `https://www.googleapis.com/auth/calendar.events` for the calendar;
   - `https://www.googleapis.com/auth/gmail.readonly` for email.
5. **Fill in the links Google wants before it will publish.** Under **Branding**, below the logo, give a home page and a privacy policy, and under
   **Authorised domains** add the site they are on. Google doesn't mark these as needed, but **Publish app** stays grey without them. This
   project's own pages will do: `https://github.com/Sejall-089/voice-agent`, `https://github.com/Sejall-089/voice-agent/blob/master/PRIVACY.md` and
   `github.com`. Leave the logo empty: adding one means a review by Google. Press **Save**.
6. **Publish it.** Under **Audience**, press **Publish app**, so it says **In production**. Left in "Testing", Google ends every sign-in after 7 days.
   It then says your app requires verification. You don't need to send it.
7. **Make the ID.** Under **Clients**, press **Create client**, choose **Desktop app**, and create it. Copy the **Client ID** and the **Client secret**.
8. In Voice Agent, open **Accounts → Google → Use your own Google setup**, paste both, and press **Save**. Then press **Sign in with Google**.

Google shows a page that says it hasn't verified this app. It is your own project: choose **Advanced**, then **Go to** its name.

Changing the ID later means signing in again: a sign-in works only with the setup it was made with.
