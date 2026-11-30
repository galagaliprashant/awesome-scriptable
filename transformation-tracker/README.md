# Transformation Tracker widgets

A Scriptable script that logs your day into the **WEIGHT TRACKER** tab of
the Transformation Program Google Sheet and shows two home-screen widgets:

| Widget size | Design | Shows |
|---|---|---|
| Medium | **Trend** | Latest weight, change since Day 1, 7-day average, lowest weight, trend chart |
| Large | **Today Board** | Day number, today's weight, the 6 habits with due times, 30-day % per habit, done today, best streak |
| Small | Compact | Weight, change since Day 1, habits done today |

Tapping a widget opens the check-in. Only the WEIGHT TRACKER tab
(columns B–K) is ever read or written.

## 1. Connect the sheet (one time, ~5 min)

1. Open the sheet → **Extensions → Apps Script**.
2. Replace the editor contents with [`Code.gs`](Code.gs) and save.
3. **Project Settings (gear) → Script properties → Add property**:
   key `PIN`, value a PIN of your choice (e.g. 6 digits). This is your login.
4. **Deploy → New deployment → Web app**
   - Execute as: **Me**
   - Who has access: **Anyone** (the PIN protects it)
5. Authorize when asked, then copy the **Web app URL** (ends in `/exec`).

If you edit `Code.gs` later, use **Deploy → Manage deployments → Edit → New version**
so the same URL keeps working.

## 2. Install on iPhone

1. Install **Scriptable** from the App Store.
2. Create a new script named `TransformationTracker` and paste
   [`TransformationTracker.js`](TransformationTracker.js).
3. Run it once: paste the Web app URL and your PIN to log in. They are
   stored in the iOS Keychain.
4. Choose **Turn on daily reminders** if you want 9 AM / 5 PM / 9 PM nudges.

## 3. Add the widgets

Long-press the home screen → **+** → Scriptable → pick **Medium** (Trend) and/or
**Large** (Today Board) → long-press the widget → **Edit Widget** →
Script: `TransformationTracker`, When Interacting: **Run Script**.

## Daily use

Run the script (or tap a widget) → **Log today** → tap *Weight*, tick habits,
**Save to sheet**. Tap the date at the top to fill in a missed day.
Saving a date after the last row adds the missing rows (Day #, date,
`kg`, checkboxes, same formatting).

Widgets refresh about every 30 minutes (iOS decides the exact timing) and show
the last saved data, marked *offline*, when there's no connection.
