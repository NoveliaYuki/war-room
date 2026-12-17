/** Properties that the app and the Google scripts add to `window`. */
interface Window {
  /** Shows a toast message; assigned by `public/js/app.js`. */
  showToast?: (message: string, type?: string, duration?: number) => void;
  /** Google Identity Services, loaded from an external script. */
  google?: any;
  /** Google API client, loaded from an external script. */
  gapi?: any;
}

/** A JSON record exchanged with the API, such as a job, stage, question, or technology. */
type ApiRecord = Record<string, any>;
