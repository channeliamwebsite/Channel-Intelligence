import analystAvatar from '../assets/images/analyst_profile_1797477211712.jpg';
import execCeo1 from '../assets/images/exec_ceo_1_1797477212271.jpg';
import execFounder2 from '../assets/images/exec_founder_2_1797477213769.jpg';
import execInvestor3 from '../assets/images/exec_investor_3_1797477214541.jpg';
import execDirector4 from '../assets/images/exec_director_4_1797477215117.jpg';

export const DEMO_ASSETS = {
  analystAvatar,
  execCeo1,
  execFounder2,
  execInvestor3,
  execDirector4,
} as const;

export const CURRENT_ANALYST = {
  id: 'usr-analyst-1',
  name: 'Meera Nair',
  role: 'Lead Audience Intelligence Analyst',
  email: 'meera.nair@channeliam-demo.example',
  avatar: DEMO_ASSETS.analystAvatar,
};

export const TEAM_MEMBERS = [
  'Meera Nair',
  'Arjun Menon',
  'Riya Thomas',
  'Karthik Subramanian',
  'Faisal Al-Rashid',
];
