import React from 'react';
import { Link } from 'react-router-dom';

/**
 * DRAFT wording, not reviewed by a lawyer. Before publishing: have it approved, set
 * CONTACT to an address that is read, then set DRAFT to false.
 */
const DRAFT = true;
const CONTACT: string | null = null;

const LINK = 'text-blue-600 hover:underline';
const Ext: React.FC<{ href: string; children: React.ReactNode }> = ({ href, children }) => (
  <a href={href} target="_blank" rel="noreferrer" className={LINK}>{children}</a>
);
const Section: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <section className="space-y-2">
    <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
    {children}
  </section>
);

export const Privacy: React.FC = () => (
  <div className="min-h-screen bg-[#F8FAFC] px-4 py-10">
    <main className="max-w-2xl mx-auto bg-white border border-slate-200 rounded-lg p-6 space-y-6 text-xs text-slate-700 leading-relaxed">
      <div>
        <Link to="/" className={LINK}>Back to the app</Link>
        <h1 className="text-lg font-semibold text-slate-900 mt-3">Privacy Policy</h1>
        <p className="text-slate-500">Channeliam Audience Intelligence</p>
      </div>
      {DRAFT && (
        <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900" role="note">
          Draft. This text has not been approved yet.
        </p>
      )}
      <Section title="YouTube">
        <p>This app uses YouTube API Services to read public information about one connected YouTube channel, its videos and their public comments. It cannot change anything on YouTube.</p>
        <p>By using this app you agree to be bound by the <Ext href="https://www.youtube.com/t/terms">YouTube Terms of Service</Ext>. Google explains how it handles data in the <Ext href="http://www.google.com/policies/privacy">Google Privacy Policy</Ext>.</p>
      </Section>
      <Section title="What we store">
        <ul className="list-disc pl-5 space-y-1">
          <li>From YouTube: the channel&apos;s name and picture; video titles, descriptions and view, like and comment counts; the text, date and like count of comments.</li>
          <li>About people who comment: no name, picture, profile link or channel ID, only a code that cannot be read back as a name. The text of a comment can itself contain personal details.</li>
          <li>About people who sign in: name, email address, role, and a record of changes made in the app.</li>
          <li>In your browser: the sign-in session and display preferences. There are no advertising or tracking cookies.</li>
        </ul>
      </Section>
      <Section title="How we use it">
        <p>Members of the workspace read comments to understand the channel&apos;s audience. We do not sell this data or use it for advertising. It is stored with our hosting providers, Supabase and Vercel, and is visible only to invited members.</p>
      </Section>
      <Section title="How long we keep it">
        <p>Comments, video details and channel details are deleted when YouTube has not confirmed them for 28 days. Video IDs and links stay so that a video can be recognised again.</p>
      </Section>
      <Section title="Asking us to delete your data">
        <p>If you commented on one of our videos, send us the comment or a link to it. We delete your stored comments within 7 days and do not import them again. This does not change anything on YouTube: to remove a comment there, delete it on YouTube.</p>
        <p>Contact: {CONTACT ? <a href={`mailto:${CONTACT}`} className={LINK}>{CONTACT}</a> : <strong>address to be added before publication</strong>}</p>
      </Section>
    </main>
  </div>
);
