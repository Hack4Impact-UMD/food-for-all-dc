<div align="center">
  <img src="my-app/src/assets/food-for-all-dc-logo.jpg" alt="Food For All DC logo" title="Food For All DC" height="120" />
  
  # 🥗 Food For All DC
  
  <p>
    <b>Modernizing food delivery for our community</b><br>
    <i>A nonprofit dedicated to feeding those in need</i>
  </p>

  <p>
    <a href="#quick-start"><img src="https://img.shields.io/badge/Setup-Guide-257E68" alt="Setup Guide"></a>
    <a href="#project-structure"><img src="https://img.shields.io/badge/Project-Structure-257E68" alt="Project Structure"></a>
    <a href="#tech-stack"><img src="https://img.shields.io/badge/Tech-Stack-257E68" alt="Tech Stack"></a>
    <a href="CONTRIBUTING.md"><img src="https://img.shields.io/badge/Contributing-Guide-257E68" alt="Contributing Guide"></a>
    <a href="my-app/STYLING.md"><img src="https://img.shields.io/badge/Style-Guide-257E68" alt="Style Guide"></a>
  </p>
</div>

---

## 📋 About

This project modernizes and streamlines client management and delivery scheduling for Food For All DC, a nonprofit serving our community. 🚚🥕

The system handles client intake, delivery scheduling, route optimization, and reporting. This repository contains all the code, documentation, and setup guides you need to contribute or run the Food For All DC app.

---

## 📖 Contents

- [🗺️ Roadmap](#️-roadmap)
- [⚙️ Quick Start](#-quick-start)
- [🏗️ Project Structure](#️-project-structure)
- [🔧 Tech Stack](#-tech-stack)
- [✨ Key Features](#-key-features)
- [📚 Documentation](#-documentation)
- [🤝 Contributing](#-contributing)
- [🎨 Style Guide](#-style-guide)

---

## ⚙️ Quick Start

### Prerequisites
- Node.js (v18+)
- Python 3.11+
- Firebase CLI

### Setup

1. **Clone and install:**
   ```bash
   git clone <your-repo-url>
   cd food-for-all-dc/my-app
   npm install
   ```

2. **Run frontend:**
   ```bash
   npm start
   ```
   Opens at [http://localhost:3000](http://localhost:3000)

3. **Setup Firebase emulator (optional):**
   ```bash
   npm install -g firebase-tools
   firebase login
   
   cd functions-python
   python3 -m venv venv
   source venv/bin/activate
   pip install -r requirements.txt
   
   cd ..
   firebase emulators:start
   ```
   ⚠️ **Use the Firebase Emulator for local testing only.**

---

## Client phones and Google Voice

In profile edit mode, set each number to **Cell**, **Landline**, or **Unknown**.
Existing numbers default to Unknown. Enter a valid number before selecting its
type. Replacing it resets its type; correcting a typo back to the same number
preserves it. Calendar cards and printed routes label only confirmed types.
The circles on profiles and in the client and delivery spreadsheets' Phone
columns show **L** for landline or **U** for unknown.
For valid cell numbers, the green phone icon opens Google Voice in a new tab.
Google Voice uses the browser's first Google account. Check that it is the FFA account
and verify the number before messaging. Messages stay in Google Voice.

In the Clients Query Tool, **Has Confirmed Cell Phone = No** includes clients
with no known cell on either number. **Landline Only** requires at least one
number and all listed numbers confirmed as landlines. **Has Unknown Phone Type**
identifies listed numbers still needing confirmation. Phone types do not change
DoorDash phone values or send messages automatically.

## TEFAP downloads and private archive

Active Admin, Manager and Client Intake users can open **Download TEFAP Forms**.
Editing a field mapping keeps earlier signed versions visible while any version
of the same template PDF is active. Archiving the last active version under
**Upload TEFAP Forms** hides all its submissions from this page and bulk downloads.
Restoring a version makes them visible again on refresh. Historical Drive review
remains available in **Archive settings**.
Preview and ZIP downloads use saved submissions and their original template version,
not current profile answers or a Drive login. A certification flag by itself is not
a saved form. Signatures added outside the app are not captured.

Saving again replaces the client's answers for the same template PDF and fiscal
year, including across field-map versions. The template expiry determines the
year; undated templates use the Eastern federal fiscal year at submission.
Archiving updates the existing private Drive file and removes older PDF revisions.
If archiving fails, the previous Drive copy may remain until a successful retry.
For legacy records without a saved year, use the Eastern fiscal year when submitted.
If several records match, only the newest is replaced; older copies are not deleted.
An **Outdated PDF** indicates the latest save still needs to be archived.

Downloads intentionally use ZIPs with individual PDFs instead of the old merged
print PDF. Up to 300 forms go in one ZIP; larger requests split by saved ward (or Unknown
ward), then into parts of at most 300. ZIPs contain only PDFs. The on-screen summary
counts requested, exported and failed forms. **View failed forms** lists filenames
and reasons. **Retry failed forms** exports only those forms in separate ZIPs.
Exported counts PDFs sent to the browser, not confirmed saves. Retry individual
parts if the browser blocks multiple downloads. Protect downloaded
copies separately from the app.

### Deployment and first connection

1. Confirm organizational approval and the FFA account's exclusive ownership
   of the restricted **TEFAP Forms** My Drive folder. The server pins its ID.
   Enable Drive and Picker APIs. Configure an internal web OAuth client with
   the app's JavaScript origin and `drive.file`; restrict the browser Picker
   key to the app's origins and Picker API. Set the three browser variables in
   [the environment example](my-app/.env.example); CI uses `FFA_GOOGLE_PICKER_API_KEY`
   and `FFA_GOOGLE_DRIVE_CLIENT_ID` plus the project number.
2. In Secret Manager, store the OAuth web client JSON in
   `TEFAP_DRIVE_OAUTH_CREDENTIALS`. Create a separate empty secret named
   `TEFAP_DRIVE_REFRESH_TOKEN`. Grant the Functions runtime service account
   Secret Accessor on both and Secret Version Adder **only** on the refresh
   secret. Never put these values in frontend configuration. Confirm the
   runtime can use Firestore and Firebase Auth. Grant Storage Object Viewer on
   the Firebase Storage bucket with the IAM condition
   `resource.name.startsWith("projects/_/buckets/food-for-all-dc-ffa.firebasestorage.app/objects/tefap-forms/")`
   so the runtime can read blank PDF templates without access to other objects.
3. With Node 22, run `npm ci` in `my-app`, then `npm ci --prefix functions-tefap`
   and `npm test --prefix functions-tefap`. The separate TypeScript Functions
   codebase compiles the same PDF renderer as the browser. Deploy both Functions
   codebases, then Hosting, then rules and indexes. Reload older tabs because
   the new rules require `saveTefapSubmission` instead of direct writes.
   Use `npm run emulators` to build and start TEFAP Functions locally. Live Drive calls
   are disabled in the emulator. Grant the CI deploy account Secret Manager Viewer
   on `TEFAP_DRIVE_OAUTH_CREDENTIALS` only. CI checks secret and version metadata
   before deployment; it does not need access to the secret contents.
4. An Admin opens **Upload TEFAP Forms → Archive settings → Connect Google Drive**, authorizes with the owner account
   and selects the folder within ten minutes. The backend verifies offline
   access, ownership and private permissions and writes and removes a synthetic
   test PDF. Confirm with a synthetic submission before accepting client data.
   If access is revoked, reconnect. If Google does not return a refresh token,
   revoke the prior grant in the owner's account and repeat setup. After
   successful reconnection retire unused secret versions, retaining the
   version referenced by `tefapDrive/connection`.

### Recovery and historical forms

Check the PDF preview before saving. Saving accepts any displayed rendering
warnings and archives that PDF; missing required answers still block archiving.
The certification expiry date is required. Closing the dialog after saving
does not cancel an in-progress archive.

**Localhost with production Firebase writes to the real Drive folder.** Only
signed-in admins may upload from localhost. The local browser must have all
three Drive settings; these are public configuration, not authentication.
Use emulators for testing instead of saving test forms in production.

Saving a completed form on a client profile automatically starts archiving after
both the submission and certification are saved. No separate upload or approval
is needed. Archiving failure does not undo either save. Retry from the profile
or select missing, failed or interrupted submissions under **Archive settings**
as Admin. Review template availability, version, answers
and certification completion before approving any historical upload. Investigate
flagged submissions separately; do not invent missing answers. Allow an active
job to finish before retrying (about three minutes). A reserved Drive file ID
lets a retry recover an interrupted upload without duplicating it. Downloading
or previewing never queues an archive. Keep original templates available.

Drive PDFs use `Client Name - TEFAP - YYYY-MM-DD - v2.pdf`, using the saved
name, Eastern submission date and template version. Names are visible in Drive
search and recent files. File IDs and submission metadata distinguish records
even when their displayed filenames match.

## 🏗️ Project Structure

```
food-for-all-dc/
├── my-app/
│   ├── src/
│   │   ├── auth/              # Authentication & protected routes
│   │   ├── components/        # UI components
│   │   │   └── common/        # Reusable components (Button, Input, Modal)
│   │   ├── pages/             # App pages (Calendar, Profile, Reports, etc.)
│   │   ├── services/          # Business logic & API services
│   │   ├── context/           # React context providers
│   │   ├── hooks/             # Custom React hooks
│   │   ├── styles/           # CSS variables & global styles
│   │   ├── types/             # TypeScript definitions
│   │   └── utils/             # Utility functions
│   ├── functions-python/      # Python Cloud Functions
│   ├── functions-tefap/       # Private Google Drive archiving (Node 22)
│   ├── package.json           # Frontend dependencies
│   └── firebase.json          # Firebase configuration
├── clean-code archive/        # Documentation archive
└── README.md                  # This file
```

---

## 🔧 Tech Stack

<table>
  <tr>
    <td width="50%">
      <h3>Frontend</h3>
      <ul>
        <li>React 18 + TypeScript</li>
        <li>Material UI (MUI v7)</li>
        <li>CSS Modules</li>
        <li>React Router v6</li>
        <li>DayPilot Calendar</li>
        <li>Leaflet (maps)</li>
        <li>React Virtuoso (virtualization)</li>
        <li>Luxon (date handling)</li>
      </ul>
    </td>
    <td width="50%">
      <h3>Backend</h3>
      <ul>
        <li>Firebase (Firestore, Auth, Cloud Functions)</li>
        <li>Python Cloud Functions:
          <ul>
            <li>Geocoding (address → coordinates)</li>
            <li>Clustering (delivery route optimization)</li>
            <li>User management (account deletion)</li>
            <li>Scheduled tasks (daily delivery updates)</li>
          </ul>
        </li>
      </ul>
    </td>
  </tr>
</table>

---

## ✨ Key Features

- **Client Management** - Client profiles, intake, and data management
- **Calendar** - Delivery scheduling and event management
- **Routes** - Delivery route planning and optimization
- **Reports** - Summary, client, and referral agency reports
- **User Management** - Role-based access (Admin, Manager, ClientIntake, Driver)

---

## 📚 Documentation

- **[Contributing Guide](CONTRIBUTING.md)** - How to contribute, code standards, and PR guidelines
- **[Styling Guide](my-app/STYLING.md)** - CSS Modules, theme variables, and component patterns
- **[Cursor Rules](.cursorrules)** - Code standards and architecture patterns

## 🔒 Security

- Client-side route protection via `ProtectedRoute`
- Password minimum: 8 characters
- Environment variables for sensitive config

---

## 🤝 Contributing

We welcome contributions! Please read our **[Contributing Guidelines](CONTRIBUTING.md)** before submitting a PR.

The guide covers:
- Code standards and best practices
- Git workflow and commit conventions
- Pull request process
- Common development workflows
- Style guide reference

---

## 🎨 Style Guide

<div align="center">
  <table>
    <tr>
      <td align="center">
        <h3>🖌️ Consistent Style, Beautiful App!</h3>
        <p>To keep our codebase clean and our UI/UX delightful, please check out our comprehensive style guide:</p>
        <p><a href="my-app/STYLING.md"><b>📚 STYLING.md</b></a></p>
      </td>
    </tr>
  </table>
</div>

The style guide covers:
- CSS Modules and theme variables
- Component patterns and best practices
- Code formatting and naming conventions

Following these guidelines helps everyone build a better Food For All DC experience!

---

## 📄 License

This project is licensed under the Apache License 2.0. See the [LICENSE](LICENSE) file for details.

Copyright 2025 National School Climate Center

---

## Scripts

```bash
npm start          # Development server
npm run build      # Production build
npm run lint       # Run ESLint
npm run lint:fix   # Fix linting issues
npm run format     # Format code with Prettier
```

---

<div align="center">
  <h3>🎉 Happy coding! 🎉</h3>
  <p>Together, we'll make Food For All DC even more impactful! 🥗</p>
  <p>If you have questions or need help, feel free to reach out via <a href="https://github.com/your-repo/issues">GitHub Issues</a>!</p>
</div>
