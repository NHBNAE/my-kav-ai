// Google Drive bridge for Kav AI. Uses the same Google account as the existing Gmail Apps Script.
 // Run authorizeDrive() once from the Apps Script editor and approve the Google consent screen.
 // This file adds the Drive authorization probe; the phone/API actions are wired in a later step.

function authorizeDrive() {
  // Accessing the root folder triggers the Drive OAuth consent flow.
  return DriveApp.getRootFolder().getName();
}
