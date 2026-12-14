import { Award, BellRing, CalendarCheck, ClipboardList, Compass, FileSearch, LayoutDashboard, UserCog } from "lucide-react";
import type { NavItem } from "../../layouts/WorkspaceLayout.js";

export interface StudentNavCounts {
  radar?: number;
  applications?: number;
  mockTests?: number;
  announcements?: number;
  offers?: number;
}

export function buildStudentNavItems(counts?: StudentNavCounts): NavItem[] {
  return [
    { label: "Overview", to: "/student", icon: <LayoutDashboard className="w-4 h-4" /> },
    { label: "Opportunity Radar", to: "/student/drives", icon: <Compass className="w-4 h-4" />, badge: counts?.radar },
    {
      label: "Applications & Schedule",
      to: "/student/applications",
      icon: <CalendarCheck className="w-4 h-4" />,
      badge: counts?.applications,
    },
    {
      label: "Mock Tests",
      to: "/student/mock-tests",
      icon: <ClipboardList className="w-4 h-4" />,
      badge: counts?.mockTests,
    },
    {
      label: "Announcements",
      to: "/student/announcements",
      icon: <BellRing className="w-4 h-4" />,
      badge: counts?.announcements,
    },
    {
      label: "Official Offers",
      to: "/student/offers",
      icon: <Award className="w-4 h-4" />,
      badge: counts?.offers,
    },
    { label: "Resume ATS", to: "/student/ats", icon: <FileSearch className="w-4 h-4" /> },
    { label: "Profile & Security", to: "/student/profile", icon: <UserCog className="w-4 h-4" /> },
  ];
}
