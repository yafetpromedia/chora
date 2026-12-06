export const inviteAcceptUiAm = {
  login: "ግባ",
  invalidTitle: "ልክ ያልሆነ ግብዣ",
  loadInvalid: "ይህ የግብዣ አገናኝ ልክ አይደለም ወይም ጊዜው አልፏል።",
  goSignIn: "ወደ መግቢያ ይሂዱ",
  loading: "ግብዣ በመጫን ላይ…",
  expiredTitle: "ግብዣ ጊዜው አልፏል",
  expiredBody: "አዲስ አገናኝ ከ {school} አስተዳዳሪ ይጠይቁ።",
  eyebrow: "ተጋብተዋል",
  joinSchool: "{school} ይቀላቀሉ",
  createRole: "የ{role} መለያዎን ይፍጠሩ",
  createRoleLabel: "የ{role} መለያ · {label}",
  studentId: "የተማሪ መለያ",
  studentIdPh: "ከትምህርት ቤትዎ",
  firstName: "ስም",
  lastName: "የአባት ስም",
  username: "ተጠቃሚ ስም",
  email: "ኢሜይል (መገናኛ)",
  password: "የይለፍ ቃል",
  joining: "በመቀላቀል ላይ…",
  accept: "ግብዣ ተቀበል",
  joinFailed: "መቀላቀል አልተቻለም",
} as const;

export const verifyReportCardUiAm = {
  incomplete: "የማረጋገጫ አገናኙ ሙሉ አይደለም።",
  invalid: "ይህ የሪፖርት ካርድ ሊረጋገጥ አልተቻለም። አገናኙ ልክ ላይሆን ይችላል።",
  loading: "ሪፖርት ካርድ በማረጋገጥ ላይ…",
  verified: "የተረጋገጠ ሪፖርት ካርድ",
  invalidTitle: "ማረጋገጥ አልተቻለም",
  school: "ትምህርት ቤት",
  student: "ተማሪ",
  grade: "ክፍል",
  year: "የትምህርት ዓመት",
  issued: "የተሰጠበት",
  verifiedAt: "ተረጋግጧል በ",
  platform: "መድረክ",
} as const;

export const adminSettingsUiAm = {
  tabSchool: "የትምህርት ቤት መገለጫ",
  tabAttendance: "መገኘት",
  tabNotifications: "ማሳወቂያዎች",
  tabAccess: "መዳረሻ እና ግብዣ",
  tabPlan: "መዋቅር እና ሪፖርቶች",
} as const;

export const adminSupportUiAm = {
  heroTitle: "ችግር ሪፖርት አድርግ",
  heroSub:
    "የክፍያ፣ ቴክኒካል ወይም መለያ ችግሮችን ወደ {brand} የመድረክ ማዕከል ይላኩ። ምላሾችን እዚህ ይከታተሉ።",
  badgeControl: "የቁጥጥር ማዕከል",
  badgeAdmin: "የትምህርት ቤት አስተዳዳሪ",
  newReport: "አዲስ ሪፖርት",
  newReportSub: "የመድረክ ድጋፍ ፈጣን እንዲሰራ ችግሩን በግልጽ ይግለጹ።",
  loadFailed: "ትኬቶችን መጫን አልተቻለም",
  sendFailed: "ሪፖርት መላክ አልተቻለም",
} as const;

export const adminFinanceUiAm = {
  heroTitle: "የትምህርት ቤት ፋይናንስ",
  heroSubLoading:
    "ገቢዎችን ይከታተሉ፣ ተማሪዎችን ይከፍሉ፣ ክፍያዎችን ያረጋግጡ እና መዝገቦችን ያስወግዱ።",
  dashTrend: "የተሰበሰበ ገቢ",
  dashTrendSub: "ባለፉት 6 ወራት የተጠናቀቁ ክፍያዎች",
  dashMix: "ገንዘቡ የት እንዳለ",
  dashMixSub: "የተሰበሰበ እና ገና ያልተከፈለ",
  dashTypes: "በክፍያ አይነት",
  dashTypesSub: "የተጠየቀ እና የተሰበሰበ",
  dashCollected: "የተሰበሰበ",
  dashOutstanding: "ገና ያልተከፈለ",
  dashBilled: "የተጠየቀ",
  dashEmptyTrend: "በዚህ ጊዜ የተጠናቀቀ ክፍያ የለም።",
  dashEmptyTypes: "እስካሁን የተመደበ ክፍያ የለም። መርሐግብር ፍጠሩ፣ ከዚያ ለክፍል ይመድቡ።",
  dashWindowTotal: "የ6 ወር ድምር",
  statusPending: "በመጠባበቅ ላይ",
  statusPartial: "ከፊል",
  statusPaid: "ተከፍሏል",
  statusOverdue: "ጊዜው ያለፈ",
  statusScholarship: "ስኮላርሺፕ",
} as const;