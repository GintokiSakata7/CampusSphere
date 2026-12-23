import {
  BellRing,
  Briefcase,
  Building2,
  CalendarCheck,
  FileSpreadsheet,
  GraduationCap,
  LayoutDashboard,
  Users,
} from "lucide-react";
import type { NavItem } from "../../layouts/WorkspaceLayout.js";

export const TPO_NAV: NavItem[] = [
  { label: "Overview", to: "/tpo", icon: <LayoutDashboard className="w-4 h-4" />, section: "Daily Work" },
  { label: "Drives & Offers", to: "/tpo/drives", icon: <CalendarCheck className="w-4 h-4" />, section: "Daily Work" },
  { label: "Students", to: "/tpo/students", icon: <GraduationCap className="w-4 h-4" />, section: "Daily Work" },
  { label: "Companies & Recruiters", to: "/tpo/companies", icon: <Briefcase className="w-4 h-4" />, section: "Partners & Notices" },
  { label: "Mock Tests & Notices", to: "/tpo/engagement", icon: <BellRing className="w-4 h-4" />, section: "Partners & Notices" },
  { label: "Organization Setup", to: "/tpo/organization", icon: <Building2 className="w-4 h-4" />, section: "Setup" },
  { label: "Staff & Coordinators", to: "/tpo/staff", icon: <Users className="w-4 h-4" />, section: "Setup" },
  { label: "Google Workspace", to: "/tpo/integrations", icon: <FileSpreadsheet className="w-4 h-4" />, section: "Setup" },
];
