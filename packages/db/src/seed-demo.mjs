import crypto from "node:crypto";
import postgres from "postgres";

const dbUrl = process.env.DATABASE_URL;
const requestedSlug = (process.env.DEMO_TENANT_SLUG || "").trim();
const demoPassword = process.env.DEMO_USER_PASSWORD || "DemoUser#2026";

if (!dbUrl) {
  throw new Error("DATABASE_URL is required before running seed-demo.");
}

function hashPasswordNode(password) {
  const salt = crypto.randomBytes(16);
  const derived = crypto.pbkdf2Sync(password, salt, 100_000, 32, "sha256");
  return `pbkdf2_sha256$100000$${salt.toString("hex")}$${derived.toString("hex")}`;
}

const passwordHash = hashPasswordNode(demoPassword);

async function ensureUser(tx, { email, fullName, phone }) {
  const existing = await tx`SELECT id FROM users WHERE email = ${email} LIMIT 1`;
  if (existing.length > 0) {
    return existing[0].id;
  }
  const inserted = await tx`
    INSERT INTO users (email, password_hash, full_name, phone, email_verified_at, status)
    VALUES (${email}, ${passwordHash}, ${fullName}, ${phone ?? null}, NOW(), 'active')
    RETURNING id
  `;
  return inserted[0].id;
}

async function ensureMembership(tx, { tenantId, userId, role, isPrimaryOwner = false }) {
  const existing = await tx`
    SELECT id FROM tenant_memberships
    WHERE tenant_id = ${tenantId} AND user_id = ${userId} AND role = ${role}
    LIMIT 1
  `;
  if (existing.length > 0) return existing[0].id;
  const inserted = await tx`
    INSERT INTO tenant_memberships (tenant_id, user_id, role, is_primary_owner, status)
    VALUES (${tenantId}, ${userId}, ${role}, ${isPrimaryOwner}, 'active')
    RETURNING id
  `;
  return inserted[0].id;
}

const sql = postgres(dbUrl, { max: 1 });
try {
  await sql.begin(async (tx) => {
    let tenantRow;
    if (requestedSlug) {
      const found = await tx`SELECT id, name, slug FROM tenants WHERE slug = ${requestedSlug} LIMIT 1`;
      tenantRow = found[0];
    } else {
      const found = await tx`SELECT id, name, slug FROM tenants WHERE status = 'active' ORDER BY created_at ASC LIMIT 1`;
      tenantRow = found[0];
    }

    if (!tenantRow) {
      const inserted = await tx`
        INSERT INTO tenants (name, slug, aishe_code, official_domain, status, onboarding_stage)
        VALUES ('CampusBridge Demo Institute', 'demo-engineering', 'C-DEMO-001', 'demo.campusbridge.in', 'active', 'operational')
        RETURNING id, name, slug
      `;
      tenantRow = inserted[0];
      await tx`INSERT INTO tenant_settings (tenant_id) VALUES (${tenantRow.id}) ON CONFLICT DO NOTHING`;
    }

    const tenantId = tenantRow.id;
    await tx`SELECT set_config('app.current_tenant_id', ${tenantId}, true)`;

    // Ensure at least one Primary TPO exists before adding demo Additional TPO
    const primaryRows = await tx`
      SELECT user_id FROM tenant_memberships
      WHERE tenant_id = ${tenantId} AND is_primary_owner = true
      LIMIT 1
    `;
    let actorUserId = primaryRows[0]?.user_id;
    if (!actorUserId) {
      actorUserId = await ensureUser(tx, {
        email: "primary.tpo@demo.campusbridge.in",
        fullName: "Dr. Ananya Rao",
      });
      await ensureMembership(tx, { tenantId, userId: actorUserId, role: "tpo", isPrimaryOwner: true });
    }

    // Demo Additional TPO (safe to add alongside real Primary TPO)
    const addlTpoUserId = await ensureUser(tx, {
      email: "tpo.demo@demo.campusbridge.in",
      fullName: "Prof. Vikram Deshmukh",
    });
    await ensureMembership(tx, { tenantId, userId: addlTpoUserId, role: "tpo", isPrimaryOwner: false });

    // Academic year
    const existingAy = await tx`
      SELECT id FROM academic_years WHERE tenant_id = ${tenantId} AND label = '2026-27' LIMIT 1
    `;
    const acadYearId =
      existingAy[0]?.id ??
      (
        await tx`
          INSERT INTO academic_years (tenant_id, label, starts_on, ends_on, is_current)
          VALUES (${tenantId}, '2026-27', '2026-06-01', '2027-05-31', true)
          RETURNING id
        `
      )[0].id;

    // Departments & 1:1 Branches
    const deptSpecs = [
      { code: "CSE", name: "Computer Science & Engineering" },
      { code: "ECE", name: "Electronics & Communication Engineering" },
      { code: "IT", name: "Information Technology" },
    ];
    const deptByCode = {};
    const branchByCode = {};
    for (const ds of deptSpecs) {
      const existingDept = await tx`
        SELECT id FROM departments WHERE tenant_id = ${tenantId} AND code = ${ds.code} LIMIT 1
      `;
      const deptId =
        existingDept[0]?.id ??
        (
          await tx`
            INSERT INTO departments (tenant_id, code, name)
            VALUES (${tenantId}, ${ds.code}, ${ds.name})
            RETURNING id
          `
        )[0].id;
      deptByCode[ds.code] = deptId;

      const existingBranch = await tx`
        SELECT id FROM branches WHERE tenant_id = ${tenantId} AND department_id = ${deptId} LIMIT 1
      `;
      const branchId =
        existingBranch[0]?.id ??
        (
          await tx`
            INSERT INTO branches (tenant_id, department_id, code, name, degree_type)
            VALUES (${tenantId}, ${deptId}, ${ds.code}, ${ds.name}, 'BTech')
            RETURNING id
          `
        )[0].id;
      branchByCode[ds.code] = branchId;
    }

    // Batch 2027
    const existingBatch = await tx`
      SELECT id FROM batches WHERE tenant_id = ${tenantId} AND graduation_year = 2027 LIMIT 1
    `;
    const batch2027Id =
      existingBatch[0]?.id ??
      (
        await tx`
          INSERT INTO batches (tenant_id, academic_year_id, graduation_year, label)
          VALUES (${tenantId}, ${acadYearId}, 2027, 'Class of 2027')
          RETURNING id
        `
      )[0].id;

    // Demo CSE Coordinator
    const coordUserId = await ensureUser(tx, {
      email: "coord.cse@demo.campusbridge.in",
      fullName: "Prof. Meera Nair",
    });
    const coordMembershipId = await ensureMembership(tx, {
      tenantId,
      userId: coordUserId,
      role: "coordinator",
      isPrimaryOwner: false,
    });
    const existingScope = await tx`
      SELECT id FROM coordinator_scopes
      WHERE tenant_id = ${tenantId} AND membership_id = ${coordMembershipId}
      LIMIT 1
    `;
    if (existingScope.length === 0) {
      await tx`
        INSERT INTO coordinator_scopes (tenant_id, membership_id, scope_type, department_id)
        VALUES (${tenantId}, ${coordMembershipId}, 'department', ${deptByCode.CSE})
      `;
    }

    // Demo Students
    const studentSpecs = [
      {
        roll: "23DEMOCSE01",
        name: "Aarav Sharma",
        email: "aarav.cse@demo.campusbridge.in",
        dept: "CSE",
        cgpa: "8.85",
        backlogs: 0,
        placed: "unplaced",
      },
      {
        roll: "23DEMOCSE02",
        name: "Diya Verma",
        email: "diya.cse@demo.campusbridge.in",
        dept: "CSE",
        cgpa: "8.40",
        backlogs: 0,
        placed: "unplaced",
      },
      {
        roll: "23DEMOCSE03",
        name: "Rohan Mehta",
        email: "rohan.cse@demo.campusbridge.in",
        dept: "CSE",
        cgpa: "7.95",
        backlogs: 0,
        placed: "unplaced",
      },
      {
        roll: "23DEMOCSE04",
        name: "Ananya Iyer",
        email: "ananya.cse@demo.campusbridge.in",
        dept: "CSE",
        cgpa: "9.15",
        backlogs: 0,
        placed: "placed_internship",
      },
      {
        roll: "23DEMOCSE05",
        name: "Sneha Kulkarni",
        email: "sneha.cse@demo.campusbridge.in",
        dept: "CSE",
        cgpa: "6.45",
        backlogs: 1,
        placed: "unplaced",
      },
      {
        roll: "23DEMOECE01",
        name: "Kabir Patel",
        email: "kabir.ece@demo.campusbridge.in",
        dept: "ECE",
        cgpa: "8.25",
        backlogs: 0,
        placed: "unplaced",
      },
    ];

    const studentIds = {};
    for (const st of studentSpecs) {
      const uid = await ensureUser(tx, { email: st.email, fullName: st.name });
      await ensureMembership(tx, { tenantId, userId: uid, role: "student", isPrimaryOwner: false });

      const existingStu = await tx`
        SELECT id FROM student_profiles WHERE tenant_id = ${tenantId} AND roll_number = ${st.roll} LIMIT 1
      `;
      let stuId = existingStu[0]?.id;
      if (!stuId) {
        const insertedStu = await tx`
          INSERT INTO student_profiles (tenant_id, user_id, roll_number, department_id, branch_id, batch_id, placement_status)
          VALUES (${tenantId}, ${uid}, ${st.roll}, ${deptByCode[st.dept]}, ${branchByCode[st.dept]}, ${batch2027Id}, ${st.placed})
          RETURNING id
        `;
        stuId = insertedStu[0].id;

        await tx`
          INSERT INTO student_academic_records (student_id, tenant_id, current_cgpa, active_backlogs, verified_by)
          VALUES (${stuId}, ${tenantId}, ${st.cgpa}, ${st.backlogs}, ${actorUserId})
          ON CONFLICT (student_id) DO NOTHING
        `;
      }
      studentIds[st.roll] = stuId;
    }

    // Partner Companies
    async function ensureCompany({ name, sector, tier, website, notes }) {
      const found = await tx`SELECT id FROM companies WHERE tenant_id = ${tenantId} AND name = ${name} LIMIT 1`;
      if (found.length > 0) return found[0].id;
      const inserted = await tx`
        INSERT INTO companies (tenant_id, name, sector, tier, website, notes)
        VALUES (${tenantId}, ${name}, ${sector}, ${tier}, ${website}, ${notes})
        RETURNING id
      `;
      return inserted[0].id;
    }

    const acmeId = await ensureCompany({
      name: "Acme Cloud Systems",
      sector: "Cloud Infrastructure & SaaS",
      tier: "Product",
      website: "https://acmecloud.example.com",
      notes: "Flagship product engineering partner offering 6-month internship + PPO.",
    });
    const novaId = await ensureCompany({
      name: "Nova FinTech Labs",
      sector: "Payments & Banking Tech",
      tier: "Product",
      website: "https://novafintech.example.com",
      notes: "Zero-bond graduate engineering hiring program.",
    });

    // Demo HR Recruiter for Acme Cloud Systems
    const hrUserId = await ensureUser(tx, {
      email: "hr.acme@demo.campusbridge.in",
      fullName: "Rohan Verma (HR)",
    });
    const hrMembershipId = await ensureMembership(tx, {
      tenantId,
      userId: hrUserId,
      role: "recruiter",
      isPrimaryOwner: false,
    });
    const existingRec = await tx`
      SELECT id FROM recruiters WHERE tenant_id = ${tenantId} AND membership_id = ${hrMembershipId} LIMIT 1
    `;
    const acmeRecruiterId =
      existingRec[0]?.id ??
      (
        await tx`
          INSERT INTO recruiters (tenant_id, membership_id, company_id, designation)
          VALUES (${tenantId}, ${hrMembershipId}, ${acmeId}, 'Lead Campus Recruiter')
          RETURNING id
        `
      )[0].id;

    // Seed Drives with JDs, Required Skills, Salary/Stipend Variations, Rounds
    const regDeadline = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000);
    const driveDate = new Date(Date.now() + 20 * 24 * 60 * 60 * 1000);

    async function ensureDrive({
      companyId,
      title,
      jobType,
      ctcMin,
      ctcMax,
      stipendMonthly,
      compensationDetails,
      workMode,
      location,
      jdMarkdown,
      requiredSkills,
      minCgpa,
      maxBacklogs,
    }) {
      const existingDrive = await tx`
        SELECT id FROM drives WHERE tenant_id = ${tenantId} AND title = ${title} AND company_id = ${companyId} LIMIT 1
      `;
      if (existingDrive.length > 0) return existingDrive[0].id;

      const inserted = await tx`
        INSERT INTO drives (
          tenant_id, company_id, academic_year_id, title, job_type,
          ctc_min, ctc_max, stipend_monthly, compensation_details,
          work_mode, location, jd_markdown, required_skills,
          drive_date, registration_start_at, registration_end_at, status, created_by
        )
        VALUES (
          ${tenantId}, ${companyId}, ${acadYearId}, ${title}, ${jobType},
          ${ctcMin}, ${ctcMax}, ${stipendMonthly}, ${compensationDetails},
          ${workMode}, ${location}, ${jdMarkdown}, ${JSON.stringify(requiredSkills)}::jsonb,
          ${driveDate}, NOW(), ${regDeadline}, 'registration_open', ${actorUserId}
        )
        RETURNING id
      `;
      const driveId = inserted[0].id;

      await tx`
        INSERT INTO drive_eligibility_rules (
          drive_id, tenant_id, min_cgpa, max_active_backlogs, placed_student_policy, require_resume
        )
        VALUES (${driveId}, ${tenantId}, ${minCgpa}, ${maxBacklogs}, 'allow_all', false)
        ON CONFLICT (drive_id) DO NOTHING
      `;

      const defaultStages = [
        { order: 1, name: "Application Verified", cat: "registered" },
        { order: 2, name: "Online Coding Assessment", cat: "coding_assessment" },
        { order: 3, name: "Technical Interview", cat: "technical_interview" },
        { order: 4, name: "HR Discussion", cat: "hr_interview" },
        { order: 5, name: "Final Selection", cat: "selected" },
      ];
      for (const s of defaultStages) {
        await tx`
          INSERT INTO drive_stages (tenant_id, drive_id, sequence_order, stage_name, stage_category, is_mandatory)
          VALUES (${tenantId}, ${driveId}, ${s.order}, ${s.name}, ${s.cat}, true)
        `;
      }

      const tenantStudents = await tx`
        SELECT sp.id AS student_id, COALESCE(sar.current_cgpa, 0) AS cgpa, COALESCE(sar.active_backlogs, 0) AS backlogs
        FROM student_profiles sp
        LEFT JOIN student_academic_records sar ON sar.student_id = sp.id
        WHERE sp.tenant_id = ${tenantId}
      `;
      for (const st of tenantStudents) {
        const isEligible = Number(st.cgpa) >= Number(minCgpa) && Number(st.backlogs) <= Number(maxBacklogs);
        const unmet = [];
        if (Number(st.cgpa) < Number(minCgpa)) unmet.push(`Minimum CGPA ${minCgpa} required`);
        if (Number(st.backlogs) > Number(maxBacklogs)) unmet.push(`Max ${maxBacklogs} active backlogs allowed`);
        await tx`
          INSERT INTO drive_student_eligibility (tenant_id, drive_id, student_id, is_eligible, unmet_reasons)
          VALUES (${tenantId}, ${driveId}, ${st.student_id}, ${isEligible}, ${JSON.stringify(unmet)}::jsonb)
          ON CONFLICT (tenant_id, drive_id, student_id) DO NOTHING
        `;
      }
      return driveId;
    }

    const acmeDriveId = await ensureDrive({
      companyId: acmeId,
      title: "Software Engineer — Full Stack (2027)",
      jobType: "internship_plus_ppo",
      ctcMin: "1100000.00",
      ctcMax: "1450000.00",
      stipendMonthly: "45000.00",
      compensationDetails: "Rs. 45,000/month internship stipend (6 months) + 11–14.5 LPA full-time PPO conversion package. Zero bond.",
      workMode: "hybrid",
      location: "Bengaluru",
      requiredSkills: ["TypeScript", "React", "PostgreSQL", "Data Structures", "REST APIs"],
      jdMarkdown:
        "Build resilient multi-tenant web platforms with React, TypeScript, and PostgreSQL.\n\nSelection rounds: Online Coding Test, System & Technical Interview, and HR Discussion.",
      minCgpa: "7.50",
      maxBacklogs: 0,
    });

    await ensureDrive({
      companyId: novaId,
      title: "Graduate Engineer Trainee — Backend",
      jobType: "trainee",
      ctcMin: "800000.00",
      ctcMax: "950000.00",
      stipendMonthly: "30000.00",
      compensationDetails: "6-month paid training @ Rs. 30,000/mo followed by 8–9.5 LPA FTE confirmation.",
      workMode: "onsite",
      location: "Hyderabad",
      requiredSkills: ["SQL", "Java / Node.js", "Operating Systems", "Computer Networks"],
      jdMarkdown: "Join core ledger and real-time payments settlement backend engineering teams.",
      minCgpa: "7.00",
      maxBacklogs: 0,
    });

    // Assign HR Recruiter to Acme Drive with Kanban stage + scheduling permission
    await tx`
      INSERT INTO recruiter_drive_assignments (
        tenant_id, recruiter_id, drive_id, can_update_stages, can_schedule_interviews, can_export_applicants
      )
      VALUES (${tenantId}, ${acmeRecruiterId}, ${acmeDriveId}, true, true, true)
      ON CONFLICT (tenant_id, recruiter_id, drive_id) DO NOTHING
    `;

    // Seed sample applications across rounds for Kanban visibility while leaving Rohan, Ananya, Kabir as Eligible Not Registered
    const acmeStages = await tx`
      SELECT id, sequence_order FROM drive_stages
      WHERE tenant_id = ${tenantId} AND drive_id = ${acmeDriveId}
      ORDER BY sequence_order ASC
    `;
    const stage1 = acmeStages[0]?.id;
    const stage2 = acmeStages[1]?.id ?? stage1;
    const stage3 = acmeStages[2]?.id ?? stage2;

    const appSeeds = [
      { roll: "23DEMOCSE01", stageId: stage3, status: "in_process", cgpa: 8.85 },
      { roll: "23DEMOCSE02", stageId: stage2, status: "submitted", cgpa: 8.4 },
    ];
    for (const as of appSeeds) {
      const stuId = studentIds[as.roll];
      if (!stuId || !as.stageId) continue;
      const existingApp = await tx`
        SELECT id FROM applications
        WHERE tenant_id = ${tenantId} AND drive_id = ${acmeDriveId} AND student_id = ${stuId}
        LIMIT 1
      `;
      if (existingApp.length === 0) {
        const insertedApp = await tx`
          INSERT INTO applications (tenant_id, drive_id, student_id, status, current_stage_id, eligibility_snapshot)
          VALUES (${tenantId}, ${acmeDriveId}, ${stuId}, ${as.status}, ${as.stageId}, ${JSON.stringify({ current_cgpa: as.cgpa, active_backlogs: 0 })}::jsonb)
          RETURNING id
        `;
        await tx`
          INSERT INTO application_stage_history (tenant_id, application_id, drive_stage_id, outcome, remarks, updated_by_user_id, updated_by_role)
          VALUES (${tenantId}, ${insertedApp[0].id}, ${as.stageId}, 'pending', 'Seeded pipeline candidate', ${actorUserId}, 'tpo')
        `;
      }
    }

    // Seed 2 Mock Tests if none exist
    const existingMock = await tx`SELECT id FROM mock_tests WHERE tenant_id = ${tenantId} LIMIT 1`;
    if (existingMock.length === 0) {
      await tx`
        INSERT INTO mock_tests (
          tenant_id, title, description, topic, duration_minutes, passing_score_pct, questions, status, created_by
        )
        VALUES (
          ${tenantId},
          'Aptitude & CS Fundamentals Mock #1',
          'Timed readiness check covering time complexity, SQL indexing, and logical reasoning.',
          'technical',
          25,
          60,
          ${JSON.stringify([
            {
              id: crypto.randomUUID(),
              prompt: "What is the average time complexity of searching for a key in a balanced Binary Search Tree (e.g. AVL)?",
              options: ["O(1)", "O(log n)", "O(n)", "O(n log n)"],
              correct_index: 1,
              explanation: "Balanced BSTs keep height O(log n), so search takes O(log n) steps.",
            },
            {
              id: crypto.randomUUID(),
              prompt: "Which PostgreSQL command enforces row-level isolation even for the table owner?",
              options: [
                "ALTER TABLE t ENABLE ROW LEVEL SECURITY",
                "ALTER TABLE t FORCE ROW LEVEL SECURITY",
                "GRANT SELECT ON t TO PUBLIC",
                "CREATE INDEX idx_tenant ON t(tenant_id)",
              ],
              correct_index: 1,
              explanation: "FORCE ROW LEVEL SECURITY applies policies even to table owners.",
            },
            {
              id: crypto.randomUUID(),
              prompt: "A train running at 72 km/h crosses a 240 m platform in 20 seconds. What is the length of the train?",
              options: ["120 m", "160 m", "200 m", "240 m"],
              correct_index: 1,
              explanation: "72 km/h = 20 m/s. Distance covered in 20s = 400 m; train length = 400 - 240 = 160 m.",
            },
          ])}::jsonb,
          'published',
          ${actorUserId}
        )
      `;
    }

    // Seed Announcements if none exist
    const existingAnn = await tx`SELECT id FROM announcements WHERE tenant_id = ${tenantId} LIMIT 1`;
    if (existingAnn.length === 0) {
      await tx`
        INSERT INTO announcements (tenant_id, title, body, category, audience, target_drive_id, is_pinned, created_by)
        VALUES (
          ${tenantId},
          'Acme Cloud Systems — Pre-Placement Talk & Registration Open',
          'Eligible students from Class of 2027 (CGPA >= 7.5, 0 backlogs) are advised to review the JD & required skills and apply before the deadline.',
          'drive',
          'all_students',
          ${acmeDriveId},
          true,
          ${actorUserId}
        ),
        (
          ${tenantId},
          'Aptitude & CS Fundamentals Mock #1 Now Live',
          'Complete the published practice mock test in your Student Portal under Mock Tests to benchmark your readiness.',
          'mock_test',
          'all_students',
          NULL,
          false,
          ${actorUserId}
        )
      `;
    }

    console.warn(`Seeded CampusBridge demo placement data for tenant "${tenantRow.name}" (${tenantRow.slug}).`);
    console.warn(
      "Demo accounts (password: " +
        demoPassword +
        "): Additional TPO tpo.demo@demo.campusbridge.in | Coordinator coord.cse@demo.campusbridge.in | Recruiter hr.acme@demo.campusbridge.in | Students aarav.cse@demo.campusbridge.in, rohan.cse@demo.campusbridge.in"
    );
  });
} finally {
  await sql.end();
}
