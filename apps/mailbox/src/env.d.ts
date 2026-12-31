declare namespace Cloudflare {
  interface Env {
    MAILBOX: DurableObjectNamespace<import('./mailbox').Mailbox>;
    /** Only on the copy that QBSheet hosts, which any Director may use. */
    DIRECTORS?: RateLimit;
    /** Also only there, because qbsheet.com/join asks no other copy. */
    CODES?: DurableObjectNamespace<import('./code').Code>;
    NEAR?: DurableObjectNamespace<import('./near').Near>;
    JOINS?: RateLimit;
    HOSTED?: string;
    /** On a copy that a director deployed. */
    SETUP_SECRET?: string;
  }
}
