import React from 'react';
import { Link, useLocation } from 'react-router-dom';

/**
 * NOT APPROVED FOR PUBLICATION.
 * Set LEGAL_NAME and CONTACT once confirmed. Set DRAFT to false only after legal review.
 * While DRAFT is true, built sites show a short notice instead; the text shows only in local development.
 */
const DRAFT = true;
const SHOW_TEXT = !DRAFT || import.meta.env.DEV;
/** Provisional: named by the owner and found in public company listings. To be confirmed in the legal review. */
const LEGAL_NAME: string | null = 'Likes and Shares Private Limited';
/** Shown as the address for privacy requests. Set only once the mailbox exists and is read. */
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

/** Where Meta sends a person who asked it to have their data deleted. The code comes from meta-webhook, after the deletion. */
const DeletionNotice: React.FC = () => {
  const code = new URLSearchParams(useLocation().search).get('deletion') ?? '';
  if (!/^[0-9a-f]{32}$/.test(code)) return null;
  return (
    <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 space-y-1" role="status">
      <p className="font-semibold text-slate-900">Deletion request from Facebook or Instagram</p>
      <p>Code: <span className="font-mono break-all">{code}</span></p>
      <p>We issue a code after deleting any active connection made with the Facebook account, its access token and the data imported through it. Deleted data can remain in backups until those are deleted.</p>
    </div>
  );
};

const NotReady: React.FC = () => (
  <div className="min-h-screen bg-[#F8FAFC] px-4 py-10">
    <main className="max-w-2xl mx-auto bg-white border border-slate-200 rounded-lg p-6 space-y-3 text-xs text-slate-700 leading-relaxed">
      <Link to="/" className={LINK}>Back to the app</Link>
      <h1 className="text-lg font-semibold text-slate-900">Privacy Policy</h1>
      <DeletionNotice />
      <p>Our privacy policy is being prepared and will be published here.</p>
      <p>This app uses YouTube API Services. See the <Ext href="https://www.youtube.com/t/terms">YouTube Terms of Service</Ext> and the <Ext href="https://policies.google.com/privacy">Google Privacy Policy</Ext>.</p>
    </main>
  </div>
);

export const Privacy: React.FC = () => (SHOW_TEXT ? <PolicyText /> : <NotReady />);

const PolicyText: React.FC = () => (
  <div className="min-h-screen bg-[#F8FAFC] px-4 py-10">
    <main className="max-w-2xl mx-auto bg-white border border-slate-200 rounded-lg p-6 space-y-6 text-xs text-slate-700 leading-relaxed">
      <div>
        <Link to="/" className={LINK}>Back to the app</Link>
        <h1 className="text-lg font-semibold text-slate-900 mt-3">Privacy Policy</h1>
        <p className="text-slate-500">Channeliam Audience Intelligence</p>
      </div>
      <DeletionNotice />
      {DRAFT && (
        <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900" role="note">
          DRAFT. This policy has not been approved for publication and is not in force.
        </p>
      )}
      <Section title="Who is responsible">
        <p>{LEGAL_NAME ?? <strong>[legal entity name to be confirmed]</strong>} (&quot;Channeliam&quot;, &quot;we&quot;) runs this app and decides how the data in it is used.</p>
      </Section>
      <Section title="What this app does">
        <p>Channeliam Audience Intelligence helps our team understand the audience of our YouTube channel. It uses YouTube API Services to retrieve public information about the channel, its videos and the comments on them. It only reads this information. It cannot post, change or delete anything on YouTube.</p>
        <p>By using this app you agree to be bound by the <Ext href="https://www.youtube.com/t/terms">YouTube Terms of Service</Ext>. Google explains how it handles data in the <Ext href="https://policies.google.com/privacy">Google Privacy Policy</Ext>.</p>
        <p>We use YouTube data under the <Ext href="https://developers.google.com/youtube/terms/api-services-terms-of-service">YouTube API Services Terms of Service</Ext> and the <Ext href="https://developers.google.com/youtube/terms/developer-policies">YouTube API Services Developer Policies</Ext>.</p>
      </Section>
      <Section title="What we store">
        <ul className="list-disc pl-5 space-y-1">
          <li><strong>Channel:</strong> its name, handle, picture link and YouTube ID.</li>
          <li><strong>Videos:</strong> title, description, publish date, picture link, YouTube ID and link, and the number of views, likes and comments.</li>
          <li><strong>Comments and replies:</strong> the text, the dates, the number of likes and replies, and the comment&apos;s YouTube ID.</li>
          <li><strong>People who comment:</strong> an anonymous code instead of the name, picture, profile link or channel ID. The code does not show who you are. It does show that two comments came from the same account, so we still treat it as personal data.</li>
          <li><strong>People who sign in:</strong> name, email address, role, and a record of changes they make in the app.</li>
          <li><strong>Notes by our team:</strong> members can add their own notes and records in the app.</li>
        </ul>
        <p><strong>Comment text can contain personal information.</strong> We store the text as it was written. If someone puts a name, phone number or other personal detail in a comment, it is stored as part of the text.</p>
      </Section>
      <Section title="How we use it">
        <ul className="list-disc pl-5 space-y-1">
          <li><strong>YouTube data:</strong> to learn what our audience is interested in and to plan our content.</li>
          <li><strong>Account data:</strong> to let members sign in, to control what they can do, and to keep the app secure.</li>
          <li><strong>Change records:</strong> to see who changed or exported what.</li>
        </ul>
        <p>We do not sell this data or use it for advertising. Comments are not sent to an AI service at present. If that changes, we will update this policy first.</p>
      </Section>
      <Section title="Who can see it">
        <p>Only authorised members of our workspace can see the stored data. They must be invited and sign in. Members with permission can export comments to a file for their work.</p>
        <p>We use two service providers to run the app:</p>
        <ul className="list-disc pl-5 space-y-1">
          <li><strong>Supabase</strong> (<Ext href="https://supabase.com/privacy">privacy policy</Ext>) hosts the database, the sign-in system and the service that contacts YouTube. The data described above is stored there, in a data centre in Mumbai, India.</li>
          <li><strong>Vercel</strong> (<Ext href="https://vercel.com/legal/privacy-policy">privacy policy</Ext>) hosts the website and delivers its pages to your browser. We do not store YouTube comments there.</li>
        </ul>
        <p>Both process data for us so that the app can run. They keep technical logs, which can include your IP address, for a limited time. They may process some data outside India. Your browser also loads fonts from Google and video pictures from YouTube, so Google receives your IP address too.</p>
        <p>The app keeps your sign-in session and chosen workspace in your browser. It sets no advertising or analytics cookies.</p>
      </Section>
      <Section title="How long we keep it">
        <ul className="list-disc pl-5 space-y-1">
          <li><strong>YouTube data:</strong> YouTube&apos;s rules require us to refresh or delete the data we retrieve within set deadlines, normally 30 days. The app is built to check every day and to remove comments, video details and channel details that have not been refreshed for 28 days.</li>
          <li><strong>YouTube IDs and links:</strong> these follow the same rule. When none of a video&apos;s comments are left, the video is removed completely. If our channel has not been confirmed with YouTube for 28 days, its ID is removed too. A video that a member typed in by hand stays, without the details from YouTube.</li>
          <li><strong>Deletion records:</strong> when we erase a commenter, we keep a one-way code made from their YouTube account, and the date. This stops the app from importing that person&apos;s comments again. The record holds no name, channel ID or comment text. We keep this code for as long as we use this workspace, because without it the comments could come back.</li>
          <li><strong>Change records:</strong> the record of changes made in the app is kept for 24 months. It also notes when a commenter was erased, without naming them. The app is built to remove older entries every day.</li>
          <li><strong>Import records and notifications:</strong> records of finished imports and notifications to members are kept for 90 days. Error messages about YouTube videos are cleared after 28 days.</li>
          <li><strong>Exported files:</strong> members must delete exported files within 2 days, and the file name shows the date. The app cannot delete or check files on a member&apos;s device, so deleting data here does not delete copies that were already downloaded.</li>
          <li><strong>Backups:</strong> deleted data can remain in backups until those are deleted. We keep a separate list of deletion codes, so that people we have erased can be removed again if a backup is ever restored.</li>
        </ul>
      </Section>
      <Section title="Your rights">
        <p>Depending on the law that applies to you, you may have the right to:</p>
        <ul className="list-disc pl-5 space-y-1">
          <li>ask what personal data we hold about you, how we use it and who we share it with,</li>
          <li>ask us to correct, complete or update it,</li>
          <li>ask us to delete it,</li>
          <li>withdraw your consent, where we rely on consent,</li>
          <li>name someone to use these rights for you if you die or cannot act yourself, and</li>
          <li>complain to us and, if you are not satisfied, to the data protection authority.</li>
        </ul>
        <p>In India, these rights are set out in the Digital Personal Data Protection Act, 2023, which is coming into force in stages. The Act treats information that people have made public themselves differently, so not every right may apply to public comments. You can still send us a request.</p>
      </Section>
      <Section title="Asking us to delete your data">
        <p>If you commented on one of our videos, you can ask us to delete what we store about you. Because we do not store your name, please send us:</p>
        <ul className="list-disc pl-5 space-y-1">
          <li>a link to your comment, or</li>
          <li>a link to the video, the text of your comment and roughly when you posted it.</li>
        </ul>
        <p>We may ask a question to check that the comment is yours. Please do not send passwords or identity documents.</p>
        <p>The app has a function that erases a commenter&apos;s code and all their stored comments. It also deletes the replies to those comments. It does not delete what other people wrote elsewhere, even if they mention you. We are still checking the full process, so this draft does not promise a result or a deadline. Before this policy is published, we will state how quickly we act on requests, within the limits YouTube sets.</p>
        <p>Deleting data here does not change anything on YouTube. To remove your comment there, delete it on YouTube. If you have an account in this app, you can also ask us about your account data.</p>
        <p>Contact: {CONTACT ? <a href={`mailto:${CONTACT}`} className={LINK}>{CONTACT}</a> : <strong>address to be added before publication</strong>}</p>
      </Section>
    </main>
  </div>
);
