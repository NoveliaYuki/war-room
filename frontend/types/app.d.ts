/** One asynchronous backend call used by `public/js/app.js`. */
type AppApiCall = (...args: any[]) => Promise<any>;

/** Backend calls that `public/js/app.js` makes through the API client. */
interface AppApi {
  signOut: AppApiCall;
  getAuthMe: AppApiCall;
  uploadAvatar: AppApiCall;
  removeAvatar: AppApiCall;
  getGoogleStatus: AppApiCall;
  getGooglePickerToken: AppApiCall;
  setGoogleFolder: AppApiCall;
  backupNowGoogle: AppApiCall;
  revokeGoogleDrive: AppApiCall;
  getJobCounts: AppApiCall;
  getMeetings: AppApiCall;
  getSearchPeriods: AppApiCall;
  getJobs: AppApiCall;
  getJob: AppApiCall;
  getTechnologies: AppApiCall;
  createJob: AppApiCall;
  createSearchPeriod: AppApiCall;
  updateSearchPeriod: AppApiCall;
  deleteSearchPeriod: AppApiCall;
  exportBackup: AppApiCall;
}

/** The search period form, whose controls are read by name. */
interface SearchPeriodForm extends HTMLFormElement {
  elements: HTMLFormControlsCollection & {
    id: HTMLInputElement;
    name: HTMLInputElement;
    start_date: HTMLInputElement;
    end_date: HTMLInputElement;
  };
}
