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
    number: '01',
    name: 'Build',
    idea: 'Build the site.',
    detail: (
      <>
        QBSheet needs Node.js 24.15 or later. Run <code>npm ci</code> to install dependencies, then{' '}
        <code>npm run build</code>. The finished site lands in <code>dist/</code>.
      </>
    ),
  },
  {
    number: '02',
    name: 'Serve',
    idea: 'Put dist/ on a web host.',
    detail: (
      <>
        GitHub Pages, Cloudflare Pages, a school web server, a machine on the venue network. Asset paths are
        relative, so one build works at a domain root or inside a repository path without rebuilding it. Set{' '}
        <code>BASE_PATH</code> only if your host needs an absolute prefix.
      </>
    ),
  },
  {
    number: '03',
    name: 'Update',
    idea: 'Rebuild when you want a newer version.',
    detail: (
      <>
        Pull, build again, replace the folder. Devices already in a game keep running the build they started
        on. The new one installs quietly and waits until somebody confirms the round is over.
      </>
    ),
  },
];

/** What a host does not have to provide, which is the whole reason this page is short. */
const absences = [
  {
    title: 'No routing rules',
    body: 'The scoresheet is one page at one address, so there is no single-page-app fallback to set up. The host’s default settings work.',
  },
  {
    title: 'No database',
    body: 'Games stay on the device that scored them. There is no storage to set up or back up.',
  },
  {
    title: 'No accounts',
    body: 'Scorekeepers don’t sign in. ',
  },
  {
    title: 'No connection to our servers',
    body: 'Scoring on your copy does not contact any server we run. A room that joins a tournament can use the mailbox this project runs, unless the director turns it off.',
  },
];

/** The three commands, laid out as the one sequence on the page. */
function StepSection() {
  return (
    <section className="about-section about-flow" aria-labelledby="steps-heading">
      <div className="about-section-heading about-flow-heading about-reveal">
        <h2 id="steps-heading">Building and updating</h2>
        <p>You need a computer with Node.js. Updating later uses the same steps.</p>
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
            QBSheet builds into a folder of static files. Put that folder on a web host and you have your own
            working copy, with no application server behind it and no accounts for the people scoring with it.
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
            <p>If a host serves static files over HTTPS, it can serve QBSheet.</p>
          </div>
          <dl className="about-definition-list">
            <div>
              <dt>GitHub Pages</dt>
              <dd>
                Project repositories are served from a subpath, which the relative asset paths already handle.
                The default build works there with no configuration.
              </dd>
            </div>
            <div>
              <dt>Cloudflare Pages</dt>
              <dd>
                Set the build command to <code>npm run build</code> and the output directory to{' '}
                <code>dist/</code>. Netlify and similar hosts take the same two settings.
              </dd>
            </div>
            <div>
              <dt>Your own server</dt>
              <dd>Apache, nginx, Caddy, or whatever static hosting your school is already paying for.</dd>
            </div>
            <div>
              <dt>A venue laptop</dt>
              <dd>
                A laptop can serve <code>dist/</code> to the rooms around it. Once a game is open, QBSheet
                doesn’t need anything past that laptop.
              </dd>
            </div>
          </dl>
        </section>

        <section className="about-section about-services" aria-labelledby="services-heading">
          <div className="about-section-heading about-section-heading-narrow">
            <p className="about-kicker">Tournaments</p>
            <h2 id="services-heading">Your own mailbox and Live</h2>
            <p>
              <a href={pageUrl(slug, 'director')}>QBSheet Director</a> uses two services that this project
              runs. Either can be a copy in your own Cloudflare account, chosen on Director’s Rooms screen.
            </p>
          </div>
          <dl className="about-definition-list">
            <div>
              <dt>Mailbox</dt>
              <dd>
                Passes encrypted messages between rooms and Director when they are on different networks. It
                can also be turned off.
              </dd>
            </div>
            <div>
              <dt>QBSheet Live</dt>
              <dd>Holds the public page for a tournament. It is off until the director turns it on.</dd>
            </div>
          </dl>
        </section>

        <section className="about-section about-offline" aria-labelledby="https-heading">
          <div className="about-section-heading about-section-heading-narrow">
            <h2 id="https-heading">Serve it over HTTPS</h2>
          </div>
          <div className="about-prose">
            <p>
              The offline shell is a service worker, and browsers only install one on a secure origin. In
              practice that means HTTPS, or <code>localhost</code> while you’re testing. Over plain HTTP the
              scorer still loads and still scores, but nothing is cached, so the next device that starts cold
              needs the network again.
            </p>
            <p>Offline scoring needs a certificate.</p>
          </div>
        </section>

        <section className="about-section about-license" aria-labelledby="license-heading">
          <div className="about-section-heading about-section-heading-narrow">
            <h2 id="license-heading">License</h2>
            <p>
              QBSheet is licensed under the <a href={licenseUrl}>GNU AGPL, version 3 or later</a>. You can
              host it, modify it, and run your league’s own version of it.
            </p>
          </div>
          <div className="about-prose">
            <p>
              If you change QBSheet and then let other people use your changed version over a network, the
              AGPL asks you to offer them the source for what they’re using. You do not have to do this for an
              unmodified copy.
            </p>
          </div>
        </section>

        <section className="about-final" aria-labelledby="host-it-heading">
          <h2 id="host-it-heading">Build steps</h2>
          <p>The build steps on GitHub list every command.</p>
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
