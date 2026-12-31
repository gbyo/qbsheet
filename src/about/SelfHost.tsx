/**
 * The self-hosting page.
 *
 * # Same build-time rendering as the product page
 *
 * Like `About`, this component never runs in a browser: `aboutPrerenderPlugin` in `vite.config.ts`
 * renders it to static HTML and the deployment ships that. So it holds no state, no effects and no
 * event handlers, and it is built out of the product page's own classes rather than a second set, so
 * the two pages cannot drift apart.
 *
 * # Written for the person who has to put it somewhere
 *
 * The reader is a coach with school web hosting, a director with a Cloudflare account, or a club
 * officer with a laptop and a router in the venue. What they are deciding is whether hosting this is
 * an afternoon or a project, so the middle of the page is the three commands it actually takes, and
 * the section after it is the list of things they will not have to run. Both are what the answer
 * turns on; a feature list is not.
 *
 * # Nothing here is aspirational either
 *
 * Every claim traces to something this repository does today. The relative `base` and the
 * fragment-only routing are in `vite.config.ts`; the `dist/` output and `BASE_PATH` are the README's
 * deployment steps; the update behaviour is the generated worker's deliberate lack of `skipWaiting`;
 * on-device state is `GameDatabase`; and the license is `AGPL-3.0-or-later` in `package.json`.
 *
 * The HTTPS section exists because the offline shell is a service worker and browsers install one
 * only on a secure origin. Leaving that to a footnote would mislead exactly the reader who is
 * self-hosting in order to get offline scoring, which is the one failure this page must not cause.
 */
import type { ReactNode } from 'react';
import { ActionLinks, PageFooter, PageHeader, buildStepsUrl, licenseUrl, pageUrl } from './PageChrome';

const slug = 'self-host' as const;

/**
 * The three commands, in the order somebody runs them.
 *
 * Deliberately the same three for a first deployment and for every update after it, because that is
 * what the build actually is and because a separate "upgrading" procedure would imply state on the
 * host that there is none of.
 */
const steps: { number: string; name: string; idea: string; detail: ReactNode }[] = [
  {
    number: '1',
    name: 'Build',
    idea: 'Build the site.',
    detail: (
      <>
        Node.js 24.15 or later. Run <code>npm ci</code>, then <code>npm run build</code>. Output goes to{' '}
        <code>dist/</code>.
      </>
    ),
  },
  {
    number: '2',
    name: 'Serve',
    idea: 'Put dist/ on a web host.',
    detail: (
      <>
        Asset paths are relative, so one build works at a domain root or a subpath. Set <code>BASE_PATH</code>{' '}
        only if your host needs an absolute prefix.
      </>
    ),
  },
  {
    number: '3',
    name: 'Update',
    idea: 'Rebuild when you want a newer version.',
    detail: (
      <>
        Pull, build, replace the folder. Devices mid-game keep running the build they started on until someone
        confirms the round is over.
      </>
    ),
  },
];

/** What a host does not have to provide, which is the whole reason this page is short. */
const absences = [
  {
    title: 'No routing rules',
    body: 'One page at one address, so no single-page-app fallback.',
  },
  {
    title: 'No database',
    body: 'Games stay on the device that scored them.',
  },
  {
    title: 'No accounts',
    body: 'Scorekeepers don’t sign in.',
  },
  {
    title: 'No connection to our servers',
    body: 'Scoring contacts no server of ours. Rooms in a tournament can use this project’s mailbox unless the director turns it off.',
  },
];

/** The three commands, laid out as the one sequence on the page. */
function StepSection() {
  return (
    <section className="about-section about-flow" aria-labelledby="steps-heading">
      <div className="about-section-heading about-flow-heading about-reveal">
        <h2 id="steps-heading">Building and updating</h2>
        <p>The same steps cover updates.</p>
      </div>
      <ol className="about-stages">
        {steps.map((step) => (
          <li key={step.number}>
            <h3 className="about-stage-name">
              <span className="about-stage-number" aria-hidden="true">
                {step.number}
              </span>
              {step.name}
            </h3>
            <p className="about-stage-idea">{step.idea}</p>
            <p className="about-stage-detail">{step.detail}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

/**
 * The absences, in the tinted band.
 *
 * A set of properties rather than a stage of the sequence, so it is a section of its own for the same
 * reason the product page's assurances are: a grid directly below three numbered steps reads as a
 * fourth step.
 */
function AbsenceSection() {
  return (
    <div className="about-band">
      <section className="about-section about-assurances" aria-labelledby="absences-heading">
        <div className="about-section-heading about-reveal">
          <h2 id="absences-heading">What you don’t have to run</h2>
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
  );
}

export default function SelfHost() {
  return (
    <div className="about-page">
      <PageHeader slug={slug} />

      <main>
        <section className="about-hero" aria-labelledby="self-host-title">
          <h1 id="self-host-title">Host QBSheet yourself</h1>
          <p className="about-hero-copy">
            Scorer and this site are static files. No application server, database or accounts.
          </p>
          <ActionLinks
            slug={slug}
            primary={{ href: buildStepsUrl, label: 'Read the build steps', external: true }}
          />
        </section>

        <StepSection />

        <AbsenceSection />

        <section className="about-section about-hosts" aria-labelledby="hosts-heading">
          <div className="about-section-heading about-section-heading-narrow">
            <h2 id="hosts-heading">Where to host it</h2>
            <p>Any static host with HTTPS.</p>
          </div>
          <dl className="about-definition-list">
            <div>
              <dt>GitHub Pages</dt>
              <dd>The default build works from a project subpath.</dd>
            </div>
            <div>
              <dt>Cloudflare Pages</dt>
              <dd>
                Build command <code>npm run build</code>, output directory <code>dist/</code>. Same on
                Netlify.
              </dd>
            </div>
            <div>
              <dt>Your own server</dt>
              <dd>Apache, nginx, Caddy or school hosting.</dd>
            </div>
            <div>
              <dt>A venue laptop</dt>
              <dd>
                Serve <code>dist/</code> over the local network. No internet needed after that.
              </dd>
            </div>
          </dl>
        </section>

        <section className="about-section about-services" aria-labelledby="services-heading">
          <div className="about-section-heading about-section-heading-narrow">
            <p className="about-kicker">Tournaments</p>
            <h2 id="services-heading">Your own mailbox and Live</h2>
            <p>
              <a href={pageUrl(slug, 'director')}>QBSheet Director</a> uses two services this project runs.
              You can deploy either to your own Cloudflare account and select it on the Rooms screen.
            </p>
          </div>
          <dl className="about-definition-list">
            <div>
              <dt>Mailbox</dt>
              <dd>Relays encrypted messages between rooms and Director across networks. Optional.</dd>
            </div>
            <div>
              <dt>QBSheet Live</dt>
              <dd>Serves a tournament’s public page. Off by default.</dd>
            </div>
          </dl>
        </section>

        <section className="about-section about-offline" aria-labelledby="https-heading">
          <div className="about-section-heading about-section-heading-narrow">
            <h2 id="https-heading">Serve it over HTTPS</h2>
          </div>
          <div className="about-prose">
            <p>
              Offline support uses a service worker, which browsers only install over HTTPS or on{' '}
              <code>localhost</code>. Over plain HTTP, Scorer works but isn’t cached for offline use.
            </p>
          </div>
        </section>

        <section className="about-section about-license" aria-labelledby="license-heading">
          <div className="about-section-heading about-section-heading-narrow">
            <h2 id="license-heading">License</h2>
            <p>
              QBSheet is licensed under the <a href={licenseUrl}>GNU AGPL, version 3 or later</a>. Host it,
              modify it or run a fork for your league.
            </p>
          </div>
          <div className="about-prose">
            <p>
              If others use your modified version over a network, the AGPL requires you to offer them its
              source. An unmodified copy has no such requirement.
            </p>
          </div>
        </section>

        <section className="about-final" aria-labelledby="host-it-heading">
          <h2 id="host-it-heading">Build steps</h2>
          <p>Every command is in the README.</p>
          <ActionLinks
            slug={slug}
            primary={{ href: buildStepsUrl, label: 'Read the build steps', external: true }}
          />
        </section>
      </main>

      <PageFooter slug={slug} />
    </div>
  );
}
