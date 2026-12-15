// The Content-Security-Policy of an artifact of a comparison (a page or picture that other people's code produced):
// nothing may load, run or leave, and `sandbox` applies even if the file is opened outside our frame.
export const ARTIFACT_CSP = "default-src 'none'; style-src 'unsafe-inline' 'self'; img-src 'self' data:; form-action 'none'; base-uri 'none'; frame-ancestors 'self'; sandbox";
