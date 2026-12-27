/**
 * What QBSheet stores. Connected rooms are off until Director V2, so nothing here describes one.
 */
import { ActionLinks, PageFooter, PageHeader, githubUrl, pageUrl } from './PageChrome';

const slug = 'privacy' as const;

const absences = [
  {
    title: 'No accounts',
    body: 'Scorekeepers do not sign in. There are no user records, email addresses, passwords, or profiles, for scorekeepers or for directors.',
  },
  {
    title: 'No analytics',
    body: 'No tracking, telemetry, tag manager, or third-party scripts. A loaded page makes no request to a third-party service, and the webfont is served with the site rather than from a CDN.',
  },
  {
    title: 'No application server',
    body: 'QBSheet is a static site. Standalone scoring makes no network requests, and this project runs no back end for game data to be sent to.',
  },
  {
    title: 'No cookies',
    body: 'QBSheet sets no cookies and shows no consent banner. What it stores is kept on the device for the room’s own use.',
  },
];

export default function Privacy() {
  return (
    <div className="about-page">
      <PageHeader slug={slug} />

      <main>
        <section className="about-hero" aria-labelledby="privacy-title">
          <h1 id="privacy-title">Privacy</h1>
          <p className="about-hero-copy">
            QBSheet has no user accounts, no analytics, and no application server. This page describes what
            the software stores on a device.
          </p>
          <ActionLinks slug={slug} />
        </section>

        <div className="about-band">
          <section className="about-section about-assurances" aria-labelledby="absences-heading">
            <div className="about-section-heading about-reveal">
              <h2 id="absences-heading">Data not collected</h2>
            </div>
            <div className="about-assurance-grid about-reveal">
              {absences.map((absence) => (
                <article key={absence.title}>
                  <h3>{absence.title}</h3>
                  <p>{absence.body}</p>
                </article>
              ))}
            </div>
          </section>
        </div>

        <section className="about-section about-storage" aria-labelledby="storage-heading">
          <div className="about-section-heading about-section-heading-narrow">
            <p className="about-kicker">On the device</p>
            <h2 id="storage-heading">Data stored on the device</h2>
            <p>
              The following is stored in the browser of the device that scored the game and is readable only
              by that browser.
            </p>
          </div>
          <dl className="about-definition-list">
            <div>
              <dt>Games in progress</dt>
              <dd>
                Each accepted question, written as it is scored, so that a reload or a closed tab does not
                lose the round.
              </dd>
            </div>
            <div>
              <dt>Completed games</dt>
              <dd>Retained for seven days. Games entered manually are retained for thirty days.</dd>
            </div>
            <div>
              <dt>Settings</dt>
              <dd>
                The keyboard preference, progress through the guided practice game, and any tournament server
                this device was paired with before.
              </dd>
            </div>
            <div>
              <dt>Removal</dt>
              <dd>Clearing the browser&apos;s data for the site removes the local copy from that browser.</dd>
            </div>
          </dl>
        </section>

        <section className="about-section about-hosting-note" aria-labelledby="hosting-heading">
          <div className="about-section-heading about-section-heading-narrow">
            <p className="about-kicker">Hosting</p>
            <h2 id="hosting-heading">Requests to the web server</h2>
          </div>
          <div className="about-prose">
            <p>
              Loading a website causes a request to the server hosting it, and web servers commonly log
              requests. This applies to any deployment of QBSheet. The requests occur when the site loads;
              scoring itself transmits nothing.
            </p>
            <p>
              A self-hosted copy places those logs under your own control, because the site is static files on
              a host you choose. <a href={pageUrl(slug, 'self-host')}>Self-hosting guide</a>.
            </p>
          </div>
        </section>

        <section className="about-section about-verify" aria-labelledby="verify-heading">
          <div className="about-section-heading about-section-heading-narrow">
            <p className="about-kicker">Source</p>
            <h2 id="verify-heading">Verifying this page</h2>
          </div>
          <div className="about-prose">
            <p>
              QBSheet is open source. Each statement above describes code that can be read: what is stored,
              what is transmitted, and the single module that makes network requests at all.{' '}
              <a href={githubUrl}>Read the source</a>.
            </p>
            <p>Report anything on this page that the code does not support.</p>
          </div>
        </section>

        <section className="about-final" aria-labelledby="privacy-cta-heading">
          <h2 id="privacy-cta-heading">Other questions</h2>
          <p>
            Devices, formats, files, and licensing are covered in the <a href={pageUrl(slug, 'faq')}>FAQ</a>.
          </p>
          <ActionLinks slug={slug} />
        </section>
      </main>

      <PageFooter slug={slug} />
    </div>
  );
}
