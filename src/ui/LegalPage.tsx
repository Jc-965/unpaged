import type { ReactNode } from 'react';
import { useSyncStatus } from '../sync/sync.ts';

const UPDATED = 'December 31, 2026';

/** The privacy policy and the terms for accounts. They describe what sync.ts and the API actually store. */
export function LegalPage({ page }: { page: 'privacy' | 'terms' }) {
  const { contactEmail } = useSyncStatus();
  const contact = contactEmail ? (
    <a href={`mailto:${contactEmail}`} className="underline">
      {contactEmail}
    </a>
  ) : (
    'the person who runs this site'
  );
  return (
    <main className="mx-auto max-w-2xl px-6 py-16 leading-relaxed">
      <a href="/" className="text-sm underline">
        Back to the library
      </a>
      {page === 'privacy' ? <Privacy contact={contact} /> : <Terms contact={contact} />}
    </main>
  );
}

function Title({ children }: { children: ReactNode }) {
  return (
    <>
      <h1 className="mt-6 text-3xl font-semibold tracking-tight">{children}</h1>
      <p className="mt-1 text-sm" style={{ color: 'var(--muted)' }}>
        Last updated {UPDATED}
      </p>
    </>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-8 flex flex-col gap-3">
      <h2 className="text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function List({ items }: { items: string[] }) {
  return (
    <ul className="flex list-disc flex-col gap-1 pl-5">
      {items.map((item) => (
        <li key={item}>{item}</li>
      ))}
    </ul>
  );
}

function Privacy({ contact }: { contact: ReactNode }) {
  return (
    <>
      <Title>Privacy policy</Title>
      <Section title="Without an account">
        <p>Your books, progress, bookmarks, and settings are stored in your browser. They are not sent to this site.</p>
      </Section>
      <Section title="With an account">
        <p>If you sign in, this site stores:</p>
        <List
          items={[
            'Your email address, and the name and profile picture that Google shares during sign-in.',
            'The EPUB files you import, with their titles, authors, covers, and tables of contents.',
            'Your position in each book, with a short excerpt of the text at that position.',
            'Your bookmarks, with a short excerpt of the text at each one.',
            'The type of device you last read on, such as "iPhone" or "Mac".',
          ]}
        />
        <p>This information is used only to sync your library between your devices. It is not sold or used for advertising, and the app has no analytics.</p>
      </Section>
      <Section title="Who can see it">
        <p>Other users cannot see your library. The person who runs this site has technical access to the stored data and looks at it only to fix a problem, answer a report, or meet a legal obligation.</p>
        <p>
          Google handles the sign-in, Supabase stores your sign-in record, and Cloudflare hosts the site and stores your library. Each of them also processes technical data, such as your IP address, to
          provide its service.
        </p>
      </Section>
      <Section title="Deleting your data">
        <p>
          Removing a book deletes its file, progress, and bookmarks from the server. To delete everything, open <strong>Account</strong> in the library and choose <strong>Delete account</strong>. Database
          backups can contain deleted titles, authors, progress, and bookmarks for up to 30 days.
        </p>
      </Section>
      <Section title="Children">
        <p>Accounts are not intended for children under 13.</p>
      </Section>
      <Section title="Contact">
        <p>To ask a question or request a copy of your data, contact {contact}.</p>
      </Section>
    </>
  );
}

function Terms({ contact }: { contact: ReactNode }) {
  return (
    <>
      <Title>Terms</Title>
      <Section title="Your books">
        <p>Your account is for your own personal reading. Upload only books that you have the right to copy and store, and do not share your account.</p>
        <p>You keep all your rights to what you upload. You allow this site to store it and send it back to your devices.</p>
      </Section>
      <Section title="Copyright reports">
        <p>
          If you believe that a file stored here infringes your copyright, contact {contact}. Describe the work, explain how you know that it is stored here, include your contact details, and state in good
          faith that the use is not authorized. Files that infringe are removed, and accounts that infringe repeatedly are closed.
        </p>
      </Section>
      <Section title="Fair use of the site">
        <p>Do not try to access other accounts, get around the storage limits, or disrupt the site. Accounts that do can be closed.</p>
      </Section>
      <Section title="Availability">
        <p>This is a free personal project, provided as it is and without a warranty. It can change, lose data, or shut down. Keep your own copies of your EPUB files.</p>
      </Section>
      <Section title="Changes">
        <p>If these terms change, the new version appears on this page with a new date.</p>
      </Section>
    </>
  );
}
