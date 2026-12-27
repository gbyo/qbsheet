declare namespace Cloudflare {
  interface Env {
    MAILBOX: DurableObjectNamespace<import('./mailbox').Mailbox>;
    /** Only on the copy that QBSheet hosts, which any Director may use. */
    DIRECTORS?: RateLimit;
    HOSTED?: string;
    /** On a copy that a director deployed. */
    SETUP_SECRET?: string;
  }
}
