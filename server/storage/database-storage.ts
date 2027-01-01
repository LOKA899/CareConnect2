import {
  bugReports,
  bugReportComments,
  type BugReport,
  type InsertBugReport,
  type BugReportComment,
  type InsertBugReportComment,
  users,
  providers,
  services,
  timeSlots,
  providerTimeOff,
  appointments,
  reviews,
  payments,
  refreshTokens,
  promoCodes,
  providerPricingOverrides,
  auditLogs,
  supportTickets,
  ticketMessages,
  faqs,
  announcements,
  emailTemplates,
  notificationQueue,
  platformSettings,
  locations,
  dailyMetrics,
  prescriptions,
  medicalHistory,
  healthMetrics,
  familyMembers,
  medications,
  medicationLogs,
  userNotifications,
  chatConversations,
  patientDocuments,
  type PatientDocument,
  type InsertPatientDocument,
  chatMessages,
  realtimeConversations,
  realtimeMessages,
  messageEditHistory,
  subServices,
  categories,
  catalogServices,
  practitioners,
  practitionerSchedules,
  servicePractitioners,
  servicePackages,
  servicePriceHistory,
  serviceRequests,
  packageServices,
  taxSettings,
  patientConsents,
  invoices,
  invoiceItems,
  providerEarnings,
  appointmentEvents,
  type AppointmentEvent,
  type AppointmentEventWithActor,
  type InsertAppointmentEvent,
  type User,
  type InsertUser,
  type Provider,
  type InsertProvider,
  type Service,
  type InsertService,
  type TimeSlot,
  type InsertTimeSlot,
  type ProviderTimeOff,
  type InsertProviderTimeOff,
  type Appointment,
  type InsertAppointment,
  type Review,
  type InsertReview,
  type Payment,
  type InsertPayment,
  type RefreshToken,
  type InsertRefreshToken,
  type PromoCode,
  type InsertPromoCode,
  type ProviderPricingOverride,
  type InsertProviderPricingOverride,
  type AuditLog,
  type InsertAuditLog,
  type SupportTicket,
  type InsertSupportTicket,
  type TicketMessage,
  type InsertTicketMessage,
  type Faq,
  type InsertFaq,
  type Announcement,
  type InsertAnnouncement,
  type EmailTemplate,
  type InsertEmailTemplate,
  type Notification,
  type InsertNotification,
  type PlatformSetting,
  type InsertPlatformSetting,
  type CatalogService,
  type InsertCatalogService,
  type Location,
  type InsertLocation,
  type DailyMetric,
  type InsertDailyMetric,
  type Prescription,
  type InsertPrescription,
  type MedicalHistory,
  type InsertMedicalHistory,
  type HealthMetric,
  type InsertHealthMetric,
  type FamilyMember,
  type InsertFamilyMember,
  type Medication,
  type InsertMedication,
  type MedicationLog,
  type InsertMedicationLog,
  type UserNotification,
  type InsertUserNotification,
  type ChatConversation,
  type ChatMessage,
  type InsertChatMessage,
  type RealtimeConversation,
  type RealtimeMessage,
  type ProviderWithUser,
  type ProviderWithServices,
  type AppointmentWithDetails,
  type ReviewWithPatient,
  type SubService,
  type InsertSubService,
  type Category,
  type InsertCategory,
  type TaxSetting,
  type InsertTaxSetting,
  type PatientConsent,
  type InsertPatientConsent,
  type ServiceRequest,
  type InsertServiceRequest,
  type ServiceRequestWithProvider,
  savedProviders,
  type SavedProvider,
  type InsertSavedProvider,
  type Practitioner,
  type InsertPractitioner,
  type ServicePractitioner,
  type InsertServicePractitioner,
  type ServicePackage,
  type InsertServicePackage,
  type ServicePackageWithServices,
  type Invoice,
  type InsertInvoice,
  type InvoiceItem,
  type InsertInvoiceItem,
  type ProviderEarning,
  type InsertProviderEarning,
  notificationPreferences,
  pushSubscriptions,
  videoSessions,
  providerOfficeHours,
  notificationDeliveryLogs,
  adminBroadcasts,
  referrals,
  type Referral,
  type InsertReferral,
  waitlistEntries,
  type WaitlistEntry,
  type InsertWaitlistEntry,
  wallets,
  walletTransactions,
  groupSessions,
  groupSessionParticipants,
  type GroupSession,
  type InsertGroupSession,
  type GroupSessionParticipant,
  type Wallet,
  type WalletTransaction,
  type InsertWalletTransaction,
  type NotificationPreferences,
  type InsertNotificationPreferences,
  type PushSubscription,
  type InsertPushSubscription,
  type VideoSession,
  type ProviderOfficeHours,
  type InsertProviderOfficeHours,
  type NotificationDeliveryLog,
  type AdminBroadcast,
  type InsertAdminBroadcast,
  providerGallery,
  type ProviderGalleryImage,
  type InsertProviderGalleryImage,
  providerDocuments,
  type ProviderDocument,
  type InsertProviderDocument,
  providerCredentials,
  type ProviderCredential,
  type InsertProviderCredential,
  providerCategoryPermissions,
  type ProviderCategoryPermission,
  providerBufferSettings,
  type ProviderBufferSettings,
  type InsertProviderBufferSettings,
  providerBlocks,
  type ProviderBlock,
  type InsertProviderBlock,
  appointmentSlotHolds,
  type AppointmentSlotHold,
  type InsertAppointmentSlotHold,
  adminRoles,
  type AdminRole,
  type InsertAdminRole,
  rbacPermissions,
  type RbacPermission,
  rolePermissions,
  adminAssignments,
  type AdminAssignment,
  type InsertAdminAssignment,
  packages,
  type Package,
  type InsertPackage,
  packageBenefits,
  type PackageBenefit,
  type InsertPackageBenefit,
  userPackages,
  type UserPackage,
  type InsertUserPackage,
  type PackageWithBenefits,
  type UserPackageWithDetails,
  membershipBenefitUsage,
  type MembershipBenefitUsage,
  type InsertMembershipBenefitUsage,
  type PractitionerSchedule,
  type InsertPractitionerSchedule,
  systemEvents,
  type SystemEvent,
  type InsertSystemEvent,
  providerWallets,
  type ProviderWallet,
  providerLedger,
  type ProviderLedger,
  type InsertProviderLedger,
} from "@shared/schema";
import { db, pool, runServicePackagesAndRequestsMigration } from "../db";
import { normalizeScheduleModality } from "../lib/visitType";
import { countryCurrency, type CountryCode } from "../middleware/country";
import { nativeCurrencyForCountry } from "../lib/service-currency-guard";
import { getRates, toUSDSync } from "../services/currency";
import { calculateProviderSettlement, OFFLINE_PAYMENT_METHODS } from "../lib/provider-settlement";
import { round2, roundToCents, roundBookingAmount } from "../lib/math";
import { currencyFractionDigits } from "@shared/currency";
import { eq, and, desc, or, sql, count, asc, aliasedTable, inArray, gte, lte, lt, ilike, isNull, type SQL } from "drizzle-orm";
import { canTransition, nextStatusesFor } from "../lib/appointmentStatus";
import { resolveSessionPaymentStatus } from "../lib/multi-session";

function mapProviderEarningRow(row: any): ProviderEarning {
  return {
    id: row.id,
    providerId: row.provider_id ?? row.providerId,
    appointmentId: row.appointment_id ?? row.appointmentId,
    totalAmount: String(row.total_amount ?? row.totalAmount ?? "0"),
    platformFee: String(row.platform_fee ?? row.platformFee ?? "0"),
    providerEarning: String(row.provider_earning ?? row.providerEarning ?? "0"),
    status: row.status,
    paidAt: row.paid_at ?? row.paidAt ?? null,
    paidByUserId: row.paid_by_user_id ?? row.paidByUserId ?? null,
    payoutReference: row.payout_reference ?? row.payoutReference ?? null,
    displayCurrency: row.display_currency ?? row.displayCurrency ?? null,
    displayAmount: row.display_amount ?? row.displayAmount ?? null,
    exchangeRateUsed: row.exchange_rate_used ?? row.exchangeRateUsed ?? null,
    createdAt: row.created_at ?? row.createdAt ?? null,
  } as ProviderEarning;
}

export interface AppointmentTransitionResult {
  ok: boolean;
  status: number;
  message?: string;
  allowed?: string[];
  appointment?: Appointment;
  event?: AppointmentEvent;
}

export interface IStorage {
  // Users
  getUser(id: string): Promise<User | undefined>;
  getUserByEmail(email: string): Promise<User | undefined>;
  getUserByGoogleId(googleId: string): Promise<User | undefined>;
  getAllUsers(opts?: { limit?: number }): Promise<User[]>;
  getUsersByIds(ids: string[]): Promise<User[]>;
  getUserListPaginated(opts?: {
    page?: number;
    limit?: number;
    search?: string;
    role?: string;
    countryCode?: string | null;
  }): Promise<{ rows: User[]; total: number }>;
  createUser(user: InsertUser): Promise<User>;
  updateUser(id: string, data: Partial<User>): Promise<User | undefined>;
  deleteUser(id: string): Promise<void>;
  purgeUnverifiedUser(id: string): Promise<void>;

  // Real-time Chat Methods
  getRealtimeConversations(userId: string): Promise<RealtimeConversation[]>;
  getRealtimeMessages(conversationId: string): Promise<RealtimeMessage[]>;
  createRealtimeMessage(message: any): Promise<RealtimeMessage>;
  getOrCreateRealtimeConversation(p1: string, p2: string, opts?: { appointmentId?: string; contextType?: string }): Promise<RealtimeConversation>;
  getConversationForAppointment(appointmentId: string): Promise<RealtimeConversation | undefined>;
  lockConversation(conversationId: string, lockedAt: Date): Promise<void>;

  // AI Chat Integration Methods
  getConversation(id: string): Promise<ChatConversation | undefined>;
  getAllConversations(): Promise<ChatConversation[]>;
  createConversation(title: string): Promise<ChatConversation>;
  deleteConversation(id: string): Promise<void>;
  getMessagesByConversation(conversationId: string): Promise<ChatMessage[]>;
  createMessage(conversationId: string, role: string, content: string): Promise<ChatMessage>;

  // OTP and Email Verification
  updateUserOtp(id: string, data: { 
    emailOtpHash: string | null; 
    emailOtpExpiresAt: Date | null; 
    otpAttempts: number; 
    lastOtpSentAt?: Date;
  }): Promise<void>;
  verifyUserEmail(id: string): Promise<void>;

  // Providers
  getProvider(id: string): Promise<Provider | undefined>;
  getProviderByUserId(userId: string): Promise<Provider | undefined>;
  getProviderWithUser(id: string): Promise<ProviderWithUser | undefined>;
  getProviderWithServices(id: string): Promise<ProviderWithServices | undefined>;
  getAllProviders(opts?: { countryCode?: "HU" | "IR" | null }): Promise<ProviderWithUser[]>;
  searchProviders(opts: { q?: string; type?: string; city?: string; verifiedOnly?: boolean; approvedOnly?: boolean; minRating?: number; countryCode?: "HU" | "IR" | null; limit?: number; offset?: number; homeVisit?: boolean; online?: boolean; priceMin?: number; priceMax?: number; priceBoundsByCurrency?: Record<string, { min?: number; max?: number }> }): Promise<{ rows: ProviderWithUser[]; total: number }>;
  createProvider(provider: InsertProvider): Promise<Provider>;
  updateProvider(id: string, data: Partial<InsertProvider>): Promise<Provider | undefined>;
  deleteProvider(id: string): Promise<void>;

  // Services
  getService(id: string): Promise<Service | undefined>;
  getServicesByProvider(providerId: string): Promise<Service[]>;
  createService(service: InsertService): Promise<Service>;
  assignSubServicesToProvider(
    providerId: string,
    subServiceIds: string[],
  ): Promise<{ assigned: Service[]; skipped: { subServiceId: string; reason: string }[] }>;
  updateService(id: string, data: Partial<InsertService>, opts?: { changedBy?: string; reason?: string }): Promise<Service | undefined>;
  deleteService(id: string, opts?: { force?: boolean }): Promise<{ ok: true; soft: boolean } | { ok: false; reason: string; appointmentCount: number }>;
  restoreService(id: string): Promise<Service | undefined>;
  getServicePriceHistory(serviceId: string): Promise<any[]>;

  // Service Packages
  getServicePackage(id: string): Promise<ServicePackageWithServices | undefined>;
  getPackagesByProvider(providerId: string, opts?: { activeOnly?: boolean }): Promise<ServicePackageWithServices[]>;
  createServicePackage(pkg: InsertServicePackage, serviceIds: string[]): Promise<ServicePackageWithServices>;
  updateServicePackage(id: string, data: Partial<InsertServicePackage>, serviceIds?: string[]): Promise<ServicePackageWithServices | undefined>;
  deleteServicePackage(id: string): Promise<void>;

  // Practitioners
  getPractitioner(id: string): Promise<Practitioner | undefined>;
  getPractitionersByProvider(providerId: string): Promise<Practitioner[]>;
  createPractitioner(practitioner: InsertPractitioner): Promise<Practitioner>;
  updatePractitioner(id: string, data: Partial<InsertPractitioner>): Promise<Practitioner | undefined>;
  deletePractitioner(id: string): Promise<void>;

  // Practitioner Schedules
  getPractitionerSchedule(practitionerId: string): Promise<PractitionerSchedule | undefined>;
  upsertPractitionerSchedule(practitionerId: string, weeklySchedule: Record<string, unknown>): Promise<PractitionerSchedule>;

  // Service Practitioners
  getServicePractitioners(serviceId: string): Promise<(ServicePractitioner & { practitioner: Practitioner })[]>;
  getPractitionerServices(practitionerId: string): Promise<(ServicePractitioner & { service: Pick<Service, 'id' | 'name' | 'price'> })[]>;
  addPractitionerToService(data: InsertServicePractitioner): Promise<ServicePractitioner>;
  removePractitionerFromService(id: string): Promise<void>;
  updateServicePractitionerFee(id: string, fee: string): Promise<ServicePractitioner>;

  // Time Slots
  getTimeSlot(id: string): Promise<TimeSlot | undefined>;
  getTimeSlotsByProvider(providerId: string, date?: string): Promise<TimeSlot[]>;
  createTimeSlot(slot: InsertTimeSlot): Promise<TimeSlot>;
  updateTimeSlot(id: string, data: Partial<InsertTimeSlot>): Promise<TimeSlot | undefined>;
  deleteTimeSlot(id: string): Promise<void>;
  reserveTimeSlot(providerId: string, date: string, startTime: string, endTime: string, modality?: string | null): Promise<TimeSlot>;

  // Provider Time Off (vacation mode)
  listProviderTimeOff(providerId: string): Promise<ProviderTimeOff[]>;
  createProviderTimeOff(data: InsertProviderTimeOff): Promise<ProviderTimeOff>;
  deleteProviderTimeOff(id: string, providerId: string): Promise<boolean>;
  isProviderOnTimeOff(providerId: string, date: string): Promise<ProviderTimeOff | null>;

  // Saved Providers (favourites)
  addSavedProvider(patientId: string, providerId: string): Promise<SavedProvider>;
  removeSavedProvider(patientId: string, providerId: string): Promise<void>;
  listSavedProviders(patientId: string): Promise<ProviderWithUser[]>;
  isProviderSaved(patientId: string, providerId: string): Promise<boolean>;

  // Provider stats
  getProviderResponseTimeMinutes(providerId: string): Promise<number | null>;

  // Appointments
  getAppointment(id: string): Promise<Appointment | undefined>;
  getAppointmentWithDetails(id: string): Promise<AppointmentWithDetails | undefined>;
  getAppointmentsByPatient(patientId: string): Promise<AppointmentWithDetails[]>;
  getAppointmentsByProvider(providerId: string): Promise<AppointmentWithDetails[]>;
  /** Lightweight: returns startTimes of blocking appointments on a given date. */
  getProviderBookedStartTimes(providerId: string, date: string): Promise<string[]>;
  /** Buffer-aware: returns {startTime,endTime} of blocking appointments on a given date. */
  getProviderBookedWindows(providerId: string, date: string): Promise<Array<{startTime: string; endTime: string}>>;
  /** Lightweight: SUM of completed appointment totals for a provider. */
  getProviderRevenueTotal(providerId: string): Promise<number>;
  createAppointment(appointment: InsertAppointment): Promise<Appointment>;
  updateAppointment(id: string, data: Partial<InsertAppointment>): Promise<Appointment | undefined>;
  getAllAppointments(opts?: { limit?: number }): Promise<AppointmentWithDetails[]>;
  getAppointmentListPaginated(opts?: {
    page?: number;
    limit?: number;
    countryCode?: string | null;
    userId?: string;
  }): Promise<{ rows: AppointmentWithDetails[]; total: number }>;

  // Appointment events (audit trail for cancel / reschedule / no-show)
  createAppointmentEvent(event: InsertAppointmentEvent): Promise<AppointmentEvent>;
  getAppointmentEvents(appointmentId: string): Promise<AppointmentEventWithActor[]>;
  /** Atomically create the appointment row AND its first audit event in one tx. */
  createAppointmentWithEvent(
    appointment: InsertAppointment,
    event: Omit<InsertAppointmentEvent, "appointmentId">,
  ): Promise<{ appointment: Appointment; event: AppointmentEvent }>;
  /** Atomically update the appointment row AND insert an audit event in one tx. */
  updateAppointmentWithEvent(
    id: string,
    data: Partial<InsertAppointment>,
    event: Omit<InsertAppointmentEvent, "appointmentId">,
  ): Promise<{ appointment: Appointment; event: AppointmentEvent } | undefined>;
  /**
   * Atomically validate a lifecycle transition, lock the appointment row,
   * update it, and append its audit event. This is the only write path for
   * status changes outside appointment creation.
   */
  transitionAppointment(
    id: string,
    data: Partial<InsertAppointment>,
    event: Omit<InsertAppointmentEvent, "appointmentId">,
    options?: { allowAdminOverride?: boolean; allowNoop?: boolean },
  ): Promise<AppointmentTransitionResult>;

  // Reviews
  getReview(id: string): Promise<Review | undefined>;
  getReviewsByProvider(providerId: string, includePending?: boolean): Promise<ReviewWithPatient[]>;
  createReview(review: InsertReview): Promise<Review>;
  getReviewByAppointment(appointmentId: string): Promise<Review | undefined>;
  replyToReview(reviewId: string, reply: string): Promise<Review | undefined>;
  recomputeProviderRating(providerId: string): Promise<{ rating: string; totalReviews: number }>;

  // Service helpers
  duplicateService(id: string): Promise<Service | undefined>;
  reorderServices(updates: { id: string; sortOrder: number }[]): Promise<void>;

  // Time slot helpers
  bulkCreateTimeSlots(slots: InsertTimeSlot[]): Promise<TimeSlot[]>;
  deleteTimeSlotsByProviderAndDate(providerId: string, date: string): Promise<void>;
  deleteSlotsByRange(providerId: string, startDate: string, endDate: string): Promise<{ deletedCount: number; preservedCount: number }>;

  // Notification helpers
  getUnreadNotificationCount(userId: string): Promise<number>;
  markAllNotificationsRead(userId: string): Promise<void>;

  // Payments
  getPayment(id: string): Promise<Payment | undefined>;
  getPaymentByAppointment(appointmentId: string): Promise<Payment | undefined>;
  createPayment(payment: InsertPayment): Promise<Payment>;
  updatePayment(id: string, data: Partial<InsertPayment>): Promise<Payment | undefined>;
  getAllPayments(opts?: { limit?: number }): Promise<Payment[]>;

  // Refresh Tokens
  getRefreshTokenByHash(hash: string): Promise<RefreshToken | undefined>;
  createRefreshToken(refreshToken: InsertRefreshToken): Promise<RefreshToken>;
  deleteRefreshTokenByHash(hash: string): Promise<void>;
  deleteRefreshTokensByUser(userId: string): Promise<void>;

  // Promo Codes
  createPromoCode(data: InsertPromoCode): Promise<PromoCode>;
  getAllPromoCodes(): Promise<PromoCode[]>;
  getPromoCodeByCode(code: string): Promise<PromoCode | undefined>;
  updatePromoCode(id: string, data: Partial<PromoCode>): Promise<PromoCode | undefined>;
  deletePromoCode(id: string): Promise<void>;

  // Provider Pricing Overrides
  createProviderPricingOverride(data: InsertProviderPricingOverride): Promise<ProviderPricingOverride>;
  getProviderPricingOverride(providerId: string): Promise<ProviderPricingOverride | undefined>;
  getAllPricingOverrides(): Promise<ProviderPricingOverride[]>;
  updateProviderPricingOverride(id: string, data: Partial<ProviderPricingOverride>): Promise<ProviderPricingOverride | undefined>;
  deleteProviderPricingOverride(id: string): Promise<void>;

  // Audit Logs
  createAuditLog(data: InsertAuditLog): Promise<AuditLog>;
  getAllAuditLogs(opts?: { limit?: number; offset?: number; action?: string; entityType?: string; countryCode?: string }): Promise<{ logs: AuditLog[]; total: number }>;
  getAuditLogsByUser(userId: string, opts?: { limit?: number; offset?: number }): Promise<AuditLog[]>;

  // System Monitoring Events
  createSystemEvent(data: InsertSystemEvent): Promise<SystemEvent>;
  getSystemEvents(opts?: { limit?: number; offset?: number; eventType?: string; severity?: string; countryCode?: string; unresolvedOnly?: boolean }): Promise<{ events: SystemEvent[]; total: number }>;
  resolveSystemEvent(id: string, resolvedBy: string): Promise<SystemEvent | undefined>;
  getSystemEventStats(countryCode?: string): Promise<{
    totalUnresolved: number;
    bySeverity: Record<string, number>;
    byType: Record<string, number>;
    recentErrors: SystemEvent[];
  }>;

  // Enhanced analytics
  getEnhancedAnalytics(countryCode?: string): Promise<{
    newUsersLast30Days: number;
    newProvidersLast30Days: number;
    activePatients: number;
    returningPatients: number;
    retentionRate: number;
    avgAppointmentsPerPatient: number;
    refundCount: number;
    refundTotal: string;
    topProviders: Array<{ providerId: string; providerName: string; appointmentCount: number; revenue: string }>;
    bookingsByType: Array<{ visitType: string; count: number }>;
    cancelRate: number;
    providerApprovalsPending: number;
    verificationPending: number;
    growthSeries: Array<{ name: string; users: number; providers: number; bookings: number }>;
  }>;
  getCountryMigrationHistory(): Promise<Array<{
    id: string;
    createdAt: Date | null;
    targetUserId: string | null;
    targetUserEmail: string | null;
    targetUserName: string | null;
    fromCountry: string | null;
    toCountry: string | null;
    counts: Record<string, number> | null;
    reason: string | null;
    performedById: string | null;
    performedByEmail: string | null;
    performedByName: string | null;
  }>>;

  // Tenancy migration: move a user (and every row tied to them by tenancy)
  // from one country to another. Returns counts per table.
  migrateUserCountry(userId: string, targetCountry: string): Promise<{
    userId: string;
    fromCountry: string;
    toCountry: string;
    counts: Record<string, number>;
  }>;

  // Group sessions
  createGroupSession(data: InsertGroupSession): Promise<GroupSession>;
  listGroupSessionsByCountry(country: string, opts?: { onlyUpcoming?: boolean }): Promise<Array<GroupSession & { participantCount: number }>>;
  listGroupSessionsByProvider(providerId: string): Promise<Array<GroupSession & { participantCount: number }>>;
  getGroupSession(id: string): Promise<GroupSession | undefined>;
  getGroupSessionWithParticipants(id: string): Promise<{ session: GroupSession; participants: Array<GroupSessionParticipant & { userEmail: string | null; userFirstName: string | null; userLastName: string | null }> } | undefined>;
  updateGroupSession(id: string, data: Partial<GroupSession>): Promise<GroupSession | undefined>;
  bookGroupSessionWithWallet(opts: { sessionId: string; userId: string }): Promise<{ participant: GroupSessionParticipant; sessionStatus: string }>;
  cancelGroupSessionAndRefund(sessionId: string, performedBy: string): Promise<{ refundedCount: number; refundedTotal: number }>;
  markGroupParticipantAttendance(participantId: string, status: "registered" | "joined" | "no_show", providerUserId: string): Promise<GroupSessionParticipant>;
  recordGroupSessionJoin(sessionId: string, userId: string): Promise<GroupSessionParticipant | undefined>;
  listMyGroupBookings(userId: string): Promise<Array<GroupSessionParticipant & { session: GroupSession }>>;
  tickGroupSessionStatuses(): Promise<{ toLive: number; toCompleted: number }>;

  // Support Tickets
  createSupportTicket(data: InsertSupportTicket): Promise<SupportTicket>;
  getSupportTicket(id: string): Promise<SupportTicket | undefined>;
  getAllSupportTickets(): Promise<SupportTicket[]>;
  updateSupportTicket(id: string, data: Partial<SupportTicket>): Promise<SupportTicket | undefined>;
  deleteSupportTicket(id: string): Promise<void>;

  // Ticket Messages
  createTicketMessage(data: InsertTicketMessage): Promise<TicketMessage>;
  getTicketMessages(ticketId: string): Promise<TicketMessage[]>;

  // FAQs
  createFaq(data: InsertFaq): Promise<Faq>;
  getFaq(id: string): Promise<Faq | undefined>;
  getAllFaqs(): Promise<Faq[]>;
  updateFaq(id: string, data: Partial<Faq>): Promise<Faq | undefined>;
  deleteFaq(id: string): Promise<void>;

  // Announcements
  createAnnouncement(data: InsertAnnouncement): Promise<Announcement>;
  getAnnouncement(id: string): Promise<Announcement | undefined>;
  getAllAnnouncements(opts?: { countryCode?: string }): Promise<Announcement[]>;
  getActiveAnnouncements(): Promise<Announcement[]>;
  updateAnnouncement(id: string, data: Partial<Announcement>): Promise<Announcement | undefined>;
  deleteAnnouncement(id: string): Promise<void>;

  // Email Templates
  createEmailTemplate(data: InsertEmailTemplate): Promise<EmailTemplate>;
  getEmailTemplate(id: string): Promise<EmailTemplate | undefined>;
  getEmailTemplateByName(name: string): Promise<EmailTemplate | undefined>;
  getAllEmailTemplates(): Promise<EmailTemplate[]>;
  updateEmailTemplate(id: string, data: Partial<EmailTemplate>): Promise<EmailTemplate | undefined>;
  deleteEmailTemplate(id: string): Promise<void>;

  // Service Requests (provider → admin approval workflow)
  createServiceRequest(data: InsertServiceRequest): Promise<ServiceRequest>;
  getServiceRequest(id: string): Promise<ServiceRequest | undefined>;
  listServiceRequestsByProvider(providerId: string): Promise<ServiceRequest[]>;
  listAllServiceRequests(): Promise<ServiceRequestWithProvider[]>;
  findPendingServiceRequest(providerId: string, serviceName: string): Promise<ServiceRequest | undefined>;
  updateServiceRequest(id: string, data: Partial<ServiceRequest>): Promise<ServiceRequest | undefined>;

  // Notifications
  createNotification(data: InsertNotification): Promise<Notification>;
  getNotification(id: string): Promise<Notification | undefined>;
  getAllNotifications(): Promise<Notification[]>;
  getPendingNotifications(): Promise<Notification[]>;
  updateNotification(id: string, data: Partial<Notification>): Promise<Notification | undefined>;

  // Platform Settings
  createPlatformSetting(data: InsertPlatformSetting): Promise<PlatformSetting>;
  getPlatformSetting(key: string): Promise<PlatformSetting | undefined>;
  getAllPlatformSettings(): Promise<PlatformSetting[]>;
  getPlatformSettingsByCategory(category: string): Promise<PlatformSetting[]>;
  updatePlatformSetting(key: string, value: string): Promise<PlatformSetting | undefined>;
  deletePlatformSetting(id: string): Promise<void>;

  // Locations
  createLocation(data: InsertLocation): Promise<Location>;
  getLocation(id: string): Promise<Location | undefined>;
  getAllLocations(): Promise<Location[]>;
  updateLocation(id: string, data: Partial<Location>): Promise<Location | undefined>;
  deleteLocation(id: string): Promise<void>;

  // Daily Metrics
  createDailyMetric(data: InsertDailyMetric): Promise<DailyMetric>;
  getDailyMetricByDate(date: string): Promise<DailyMetric | undefined>;
  getDailyMetrics(startDate: string, endDate: string): Promise<DailyMetric[]>;
  updateDailyMetric(id: string, data: Partial<DailyMetric>): Promise<DailyMetric | undefined>;

  // User Notifications
  getUserNotifications(userId: string): Promise<UserNotification[]>;
  createUserNotification(data: InsertUserNotification): Promise<UserNotification>;
  markNotificationRead(id: string, userId: string): Promise<void>;

  // Messaging (New)
  getChatConversations(userId: string, role: string): Promise<any[]>;
  getChatMessages(conversationId: string): Promise<ChatMessage[]>;
  createChatMessage(data: InsertChatMessage): Promise<ChatMessage>;
  getOrCreateConversation(patientId: string, providerId: string): Promise<ChatConversation>;

  // Sub-services
  getAllSubServices(): Promise<SubService[]>;
  getSubServicesByCategory(category: string): Promise<SubService[]>;
  getSubService(id: string): Promise<SubService | undefined>;
  createSubService(data: InsertSubService): Promise<SubService>;
  updateSubService(id: string, data: Partial<SubService>): Promise<SubService | undefined>;
  deleteSubService(id: string, opts?: { force?: boolean }): Promise<{ ok: true; soft: boolean } | { ok: false; reason: string; serviceCount: number; appointmentCount: number }>;
  restoreSubService(id: string): Promise<SubService | undefined>;

  // Provider Gallery
  getProviderGallery(providerId: string): Promise<ProviderGalleryImage[]>;
  getGalleryImage(id: string, providerId: string): Promise<ProviderGalleryImage | undefined>;
  addGalleryImage(data: InsertProviderGalleryImage & { publicId?: string }): Promise<ProviderGalleryImage>;
  updateGalleryImage(id: string, providerId: string, data: Partial<Pick<ProviderGalleryImage, 'caption' | 'sortOrder'>>): Promise<ProviderGalleryImage | undefined>;
  deleteGalleryImage(id: string, providerId: string): Promise<boolean>;
  reorderGalleryImages(providerId: string, orderedIds: string[]): Promise<void>;

  // Provider Documents
  createProviderDocument(data: Omit<ProviderDocument, 'id' | 'createdAt' | 'adminNote'> & { verificationStatus?: string }): Promise<ProviderDocument>;
  getProviderDocuments(providerId: string): Promise<ProviderDocument[]>;
  getProviderDocument(id: string): Promise<ProviderDocument | undefined>;
  getAllProviderDocuments(filters?: { status?: string; countryCode?: string }): Promise<Array<ProviderDocument & { providerName: string }>>;
  updateProviderDocumentStatus(id: string, status: string, adminNote?: string): Promise<ProviderDocument | undefined>;
  deleteProviderDocument(id: string): Promise<void>;

  // Provider Credentials
  createProviderCredential(data: Omit<ProviderCredential, 'id' | 'createdAt' | 'verified' | 'verifiedAt' | 'adminNote'>): Promise<ProviderCredential>;
  getProviderCredentials(providerId: string): Promise<ProviderCredential[]>;
  getPublicProviderCredentials(providerId: string): Promise<ProviderCredential[]>;
  getProviderCredential(id: string): Promise<ProviderCredential | undefined>;
  getAllProviderCredentials(filters?: { verified?: boolean; countryCode?: string }): Promise<Array<ProviderCredential & { providerName: string }>>;
  updateProviderCredential(id: string, providerId: string, data: Partial<Pick<ProviderCredential, 'credentialType' | 'title' | 'licenseNumber' | 'issuingBody'>>): Promise<ProviderCredential | undefined>;
  verifyProviderCredential(id: string, verified: boolean, adminNote?: string): Promise<ProviderCredential | undefined>;
  deleteProviderCredential(id: string): Promise<void>;

  // Provider Category Permissions
  getProviderCategoryPermissions(providerId: string): Promise<ProviderCategoryPermission[]>;
  setProviderCategoryPermissions(providerId: string, permissions: Array<{ categoryId: string; enabled: boolean }>): Promise<ProviderCategoryPermission[]>;
  clearProviderCategoryPermissions(providerId: string): Promise<void>;

  // Packages
  getPackages(filters?: { countryCode?: string; isActive?: boolean; targetUserType?: string }): Promise<PackageWithBenefits[]>;
  getPackage(id: string): Promise<PackageWithBenefits | undefined>;
  createPackage(data: InsertPackage, benefits: Omit<InsertPackageBenefit, "packageId">[]): Promise<PackageWithBenefits>;
  updatePackage(id: string, data: Partial<InsertPackage>, benefits?: Omit<InsertPackageBenefit, "packageId">[]): Promise<PackageWithBenefits | undefined>;
  deletePackage(id: string): Promise<void>;
  clonePackage(id: string, overrides?: Partial<InsertPackage>): Promise<PackageWithBenefits>;
  // User packages
  getUserPackages(userId: string, status?: string): Promise<UserPackageWithDetails[]>;
  getActiveUserPackage(userId: string, countryCode?: string): Promise<(UserPackage & { benefits: PackageBenefit[] }) | undefined>;
  getUserPackage(id: string): Promise<UserPackage | undefined>;
  createUserPackage(data: InsertUserPackage): Promise<UserPackage>;
  activateUserPackage(id: string): Promise<UserPackage | undefined>;
  expireStaleUserPackages(): Promise<number>;
  getPackagePurchaseCount(packageId: string): Promise<number>;
  getPackagePurchaseCounts(packageIds: string[]): Promise<Map<string, number>>;
  updateUserPackage(id: string, data: Partial<InsertUserPackage>): Promise<UserPackage | undefined>;
  pauseUserPackage(id: string, userId: string): Promise<UserPackage | undefined>;
  resumeUserPackage(id: string, userId: string): Promise<UserPackage | undefined>;
  cancelUserPackageRenewal(id: string, userId: string): Promise<UserPackage | undefined>;
  toggleAutoRenew(id: string, userId: string, autoRenew: boolean): Promise<UserPackage | undefined>;
  getBenefitUsage(userPackageId: string): Promise<MembershipBenefitUsage[]>;
  recordBenefitUsage(data: InsertMembershipBenefitUsage): Promise<MembershipBenefitUsage>;
  // Family member sub-resources
  getFamilyMemberAppointments(familyMemberId: string, primaryUserId: string): Promise<any[]>;
  getFamilyMemberDocuments(familyMemberId: string, primaryUserId: string): Promise<any[]>;
  getFamilyMemberConsents(familyMemberId: string, primaryUserId: string): Promise<PatientConsent[]>;
  addFamilyMemberConsent(userId: string, familyMemberId: string, data: { consentType: string; isAccepted: boolean; consentVersion?: string; ipAddress?: string; userAgent?: string }): Promise<PatientConsent>;

  // RBAC
  getAdminRoles(): Promise<AdminRole[]>;
  getAdminRoleByName(name: string): Promise<AdminRole | undefined>;
  createAdminRole(data: InsertAdminRole): Promise<AdminRole>;
  getAllPermissions(): Promise<RbacPermission[]>;
  getRolePermissions(roleId: string): Promise<string[]>;
  getAdminAssignments(filters?: { userId?: string; isActive?: boolean }): Promise<AdminAssignment[]>;
  getAdminAssignment(id: string): Promise<AdminAssignment | undefined>;
  createAdminAssignment(data: InsertAdminAssignment): Promise<AdminAssignment>;
  updateAdminAssignment(id: string, data: Partial<InsertAdminAssignment>): Promise<AdminAssignment | undefined>;
  deleteAdminAssignment(id: string): Promise<void>;
  getAdminUsersWithRoles(): Promise<any[]>;

  // Provider Buffer Settings
  getProviderBufferSettings(providerId: string, practitionerId?: string | null): Promise<ProviderBufferSettings | undefined>;
  upsertProviderBufferSettings(providerId: string, data: Partial<InsertProviderBufferSettings>, practitionerId?: string | null): Promise<ProviderBufferSettings>;

  // Provider Blocks
  getProviderBlocks(providerId: string, practitionerId?: string | null): Promise<ProviderBlock[]>;
  getProviderBlock(id: string): Promise<ProviderBlock | undefined>;
  createProviderBlock(data: InsertProviderBlock): Promise<ProviderBlock>;
  updateProviderBlock(id: string, data: Partial<InsertProviderBlock>): Promise<ProviderBlock | undefined>;
  deleteProviderBlock(id: string): Promise<void>;

  // Slot Holds
  createSlotHold(data: InsertAppointmentSlotHold): Promise<AppointmentSlotHold>;
  getSlotHold(id: string): Promise<AppointmentSlotHold | undefined>;
  deleteSlotHold(id: string): Promise<void>;
  deleteExpiredSlotHolds(): Promise<number>;
  deletePatientSlotHolds(patientId: string, providerId: string, date: string): Promise<void>;

  // Categories
  getAllCategories(includeInactive?: boolean): Promise<Category[]>;
  getCategory(id: string): Promise<Category | undefined>;
  getCategoryBySlug(slug: string): Promise<Category | undefined>;
  createCategory(data: InsertCategory): Promise<Category>;
  updateCategory(id: string, data: Partial<InsertCategory>): Promise<Category | undefined>;
  deleteCategory(id: string, opts?: { force?: boolean }): Promise<{ ok: true; soft: boolean } | { ok: false; reason: string }>;
  restoreCategory(id: string): Promise<Category | undefined>;
  ensureDefaultCategories(): Promise<void>;

  // Catalog Services (middle tier)
  getAllCatalogServices(includeInactive?: boolean): Promise<CatalogService[]>;
  getCatalogServicesByCategory(categoryId: string): Promise<CatalogService[]>;
  getCatalogService(id: string): Promise<CatalogService | undefined>;
  createCatalogService(data: InsertCatalogService): Promise<CatalogService>;
  updateCatalogService(id: string, data: Partial<CatalogService>): Promise<CatalogService | undefined>;
  deleteCatalogService(id: string): Promise<void>;

  // Medical Data
  getPrescription(id: string): Promise<Prescription | undefined>;
  getPrescriptionsByPatient(patientId: string): Promise<Prescription[]>;
  createPrescription(data: InsertPrescription): Promise<Prescription>;
  getMedicalHistoryByPatient(patientId: string): Promise<MedicalHistory[]>;
  createMedicalHistory(data: InsertMedicalHistory): Promise<MedicalHistory>;

  // Health Metrics
  getHealthMetricsByPatient(patientId: string, limit?: number): Promise<HealthMetric[]>;
  createHealthMetric(data: InsertHealthMetric): Promise<HealthMetric>;
  deleteHealthMetric(id: string, patientId: string): Promise<boolean>;

  // Family Members
  getFamilyMembersByUser(primaryUserId: string): Promise<FamilyMember[]>;
  getFamilyMember(id: string): Promise<FamilyMember | undefined>;
  createFamilyMember(primaryUserId: string, data: InsertFamilyMember): Promise<FamilyMember>;
  updateFamilyMember(id: string, primaryUserId: string, data: Partial<InsertFamilyMember>): Promise<FamilyMember | undefined>;
  // Medications
  getMedicationsByUser(userId: string): Promise<Medication[]>;
  getMedication(id: string): Promise<Medication | undefined>;
  createMedication(userId: string, data: InsertMedication): Promise<Medication>;
  updateMedication(id: string, userId: string, data: Partial<InsertMedication>): Promise<Medication | undefined>;
  deleteMedication(id: string, userId: string): Promise<boolean>;
  getMedicationLogs(userId: string, opts?: { medicationId?: string; from?: string; to?: string }): Promise<MedicationLog[]>;
  logMedicationDose(userId: string, data: InsertMedicationLog): Promise<MedicationLog>;
  deleteMedicationLog(id: string, userId: string): Promise<boolean>;
  deleteFamilyMember(id: string, primaryUserId: string): Promise<boolean>;

  // Tax Settings
  getAllTaxSettings(): Promise<TaxSetting[]>;
  getTaxSettingByCountry(country: string): Promise<TaxSetting | undefined>;
  createTaxSetting(data: InsertTaxSetting): Promise<TaxSetting>;
  updateTaxSetting(id: string, data: Partial<TaxSetting>): Promise<TaxSetting | undefined>;
  deleteTaxSetting(id: string): Promise<void>;

  // Patient Consents
  createPatientConsent(data: InsertPatientConsent): Promise<PatientConsent>;
  getPatientConsents(userId: string): Promise<PatientConsent[]>;

  // Admin Analytics
  getAnalyticsStats(countryCode?: string): Promise<{
    totalUsers: number;
    totalProviders: number;
    totalBookings: number;
    totalRevenue: number;
    pendingBookings: number;
    completedBookings: number;
    confirmedBookings: number;
    cancelledBookings: number;
    recentPayments: any[];
    revenueSeries: { name: string; revenue: number; bookings: number }[];
    platformFees: number;
    providerPayouts: number;
    avgBookingValue: number;
    revenueToday: number;
    revenueThisMonth: number;
    revenueLastMonth: number;
    revenueGrowthPct: number;
    activeProviders: number;
  }>;

  // Invoices
  getInvoice(id: string): Promise<Invoice | undefined>;
  getInvoiceByAppointment(appointmentId: string): Promise<Invoice | undefined>;
  getInvoicesByAppointment(appointmentId: string): Promise<Invoice[]>;
  getInvoiceByAppointmentAndType(appointmentId: string, invoiceType: string): Promise<Invoice | undefined>;
  getInvoicesByPatient(patientId: string): Promise<Invoice[]>;
  getInvoicesByProvider(providerId: string): Promise<Invoice[]>;
  getAllInvoices(): Promise<Invoice[]>;
  createInvoice(invoice: InsertInvoice, items: InsertInvoiceItem[]): Promise<Invoice>;
  getInvoiceItems(invoiceId: string): Promise<InvoiceItem[]>;
  getPendingInvoiceAppointments(): Promise<any[]>;

  // Provider earnings & payouts
  recordProviderEarning(appointmentId: string): Promise<ProviderEarning | null>;
  getProviderEarnings(providerId: string): Promise<ProviderEarning[]>;
  getAllProviderEarnings(): Promise<Array<ProviderEarning & { providerName?: string; appointmentNumber?: string | null }>>;
  getProviderEarningById(id: string): Promise<ProviderEarning | undefined>;
  markEarningPaid(id: string, paidByUserId: string, payoutReference?: string): Promise<ProviderEarning | undefined>;
  getEarningsSummary(providerId?: string): Promise<{
    totalEarnings: string;
    pendingAmount: string;
    paidAmount: string;
    grossProviderPayout: string;
    platformRevenue: string;
    count: number;
  }>;

  // Provider wallet & ledger
  getOrCreateProviderWallet(providerId: string): Promise<ProviderWallet>;
  updateProviderWalletBalance(providerId: string, delta: { available?: number; held?: number; pending?: number; lifetime?: number }): Promise<void>;
  addProviderLedgerEntry(entry: InsertProviderLedger): Promise<ProviderLedger>;
  getProviderLedger(providerId: string, limit?: number, offset?: number): Promise<ProviderLedger[]>;
  adjustProviderWallet(providerId: string, amount: number, entryType: string, description: string, actorId: string, referenceId?: string): Promise<ProviderWallet>;
  freezeProviderWallet(providerId: string, frozen: boolean, reason?: string): Promise<ProviderWallet | undefined>;

  // Notification preferences
  getNotificationPreferences(userId: string): Promise<NotificationPreferences | undefined>;
  upsertNotificationPreferences(userId: string, data: Partial<InsertNotificationPreferences>): Promise<NotificationPreferences>;
  // Push subscriptions
  addPushSubscription(data: InsertPushSubscription): Promise<PushSubscription>;
  removePushSubscription(endpoint: string, userId?: string): Promise<void>;
  getPushSubscriptions(userId: string): Promise<PushSubscription[]>;
  // Provider office hours
  getProviderOfficeHours(providerUserId: string): Promise<ProviderOfficeHours | undefined>;
  upsertProviderOfficeHours(providerUserId: string, data: Partial<InsertProviderOfficeHours>): Promise<ProviderOfficeHours>;
  // Realtime conversation mute/pin
  toggleConversationFlag(conversationId: string, userId: string, flag: "mute" | "pin", on: boolean): Promise<void>;
  // Admin broadcasts + delivery logs
  createAdminBroadcast(data: InsertAdminBroadcast & { recipientCount?: number }): Promise<AdminBroadcast>;
  getRecentAdminBroadcasts(limit?: number): Promise<AdminBroadcast[]>;

  // Wallet
  getOrCreateWallet(userId: string): Promise<Wallet>;
  getWalletByUserId(userId: string): Promise<Wallet | undefined>;
  getAllWallets(): Promise<Array<Wallet & { user: User }>>;
  getWalletTransactions(userId: string, limit?: number): Promise<WalletTransaction[]>;
  getWalletTransactionByIdempotencyKey(key: string): Promise<WalletTransaction | undefined>;
  topUpWallet(userId: string, amount: number, opts: {
    description?: string;
    referenceType?: string;
    referenceId?: string | null;
    idempotencyKey?: string;
    createdById?: string | null;
  }): Promise<{ wallet: Wallet; transaction: WalletTransaction }>;
  debitWallet(userId: string, amount: number, opts: {
    description: string;
    referenceType?: string;
    referenceId?: string | null;
    idempotencyKey?: string;
  }): Promise<{ wallet: Wallet; transaction: WalletTransaction }>;
  refundWallet(userId: string, amount: number, opts: {
    description: string;
    referenceType?: string;
    referenceId?: string | null;
    idempotencyKey?: string;
    createdById?: string | null;
  }): Promise<{ wallet: Wallet; transaction: WalletTransaction }>;
  adminAdjustWallet(userId: string, signedAmount: number, opts: {
    reason: string;
    adminId: string;
  }): Promise<{ wallet: Wallet; transaction: WalletTransaction }>;
  getRecentDeliveryLogs(limit?: number): Promise<NotificationDeliveryLog[]>;
  // Unread chat counts
  getUnreadChatCounts(userId: string): Promise<Record<string, number>>;

  // ── Overdue invoice reminders ──
  // "Overdue" = status != 'paid' AND dueDate < now AND
  //             (lastReminderAt IS NULL OR lastReminderAt < now - cooldown).
  getOverdueInvoicesNeedingReminder(opts?: {
    cooldownDays?: number;
    limit?: number;
  }): Promise<Invoice[]>;
  markInvoiceReminderSent(invoiceId: string): Promise<void>;
  getInvoiceById(id: string): Promise<Invoice | undefined>;

  // ── Referrals ──
  getOrCreateReferralCode(userId: string): Promise<string>;
  getUserByReferralCode(code: string): Promise<User | undefined>;
  createReferral(data: InsertReferral): Promise<Referral>;
  getReferralByReferredUser(referredUserId: string): Promise<Referral | undefined>;
  getReferralsByReferrer(referrerUserId: string): Promise<Referral[]>;
  qualifyReferral(referredUserId: string, opts: {
    appointmentId: string;
    rewardAmount: number;
    rewardCurrency: string;
  }): Promise<Referral | undefined>;

  // Aggregated leaderboard: top referrers by qualified count + total credits.
  // Returns one row per referrer with hydrated user fields for the admin UI.
  getReferralLeaderboard(limit?: number): Promise<Array<{
    userId: string;
    firstName: string | null;
    lastName: string | null;
    email: string;
    qualifiedCount: number;
    pendingCount: number;
    totalCredits: number;
    currency: string;
  }>>;

  // ── Waitlist ──
  createWaitlistEntry(data: InsertWaitlistEntry): Promise<WaitlistEntry>;
  getWaitlistEntry(id: string): Promise<WaitlistEntry | undefined>;
  getWaitlistEntriesByPatient(patientId: string): Promise<WaitlistEntry[]>;
  // For matching: returns ACTIVE entries for this provider+date in FIFO order.
  // If `slotStartTime` is provided, narrows to entries whose preferred window
  // overlaps with that start time (entries with no preferred window match all).
  getActiveWaitlistEntries(opts: {
    providerId: string;
    date: string;
    slotStartTime?: string;
    limit?: number;
  }): Promise<WaitlistEntry[]>;
  updateWaitlistEntry(id: string, data: Partial<WaitlistEntry>): Promise<WaitlistEntry | undefined>;
  cancelPatientActiveWaitlistEntries(patientId: string, providerId: string): Promise<number>;

  // ── Patient Documents ──
  createPatientDocument(data: InsertPatientDocument): Promise<PatientDocument>;
  getPatientDocument(id: string): Promise<PatientDocument | undefined>;
  getPatientDocuments(patientId: string, documentType?: string): Promise<PatientDocument[]>;
  updatePatientDocument(id: string, data: Partial<PatientDocument>): Promise<PatientDocument | undefined>;
  deletePatientDocument(id: string): Promise<void>;
  // Provider can see docs shared with them by a specific patient.
  getPatientDocumentsSharedWithProvider(patientId: string, providerId: string): Promise<PatientDocument[]>;
  // Admin: all documents (most recent first), with optional country filter.
  getAllPatientDocuments(opts?: { countryCode?: string; limit?: number; offset?: number }): Promise<PatientDocument[]>;

  // ── DB-backed idempotency (replaces in-memory apptIdempotencyCache) ──────────
  // Shared across all server instances; safe for multi-process deployments.
  checkIdempotencyKey(key: string, scope: string): Promise<{ status: number; body: any } | null>;
  setIdempotencyKey(key: string, scope: string, userId: string, status: number, body: any, expiresAtMs: number): Promise<void>;

  // ── Bug Reports ──────────────────────────────────────────────────────────────
  createBugReport(data: InsertBugReport): Promise<BugReport>;
  getBugReport(id: string): Promise<BugReport | undefined>;
  getBugReportsByUser(userId: string, opts?: { limit?: number; offset?: number }): Promise<{ reports: BugReport[]; total: number }>;
  getAdminBugReports(opts: {
    countryCode?: string | null;
    status?: string;
    severity?: string;
    priority?: string;
    category?: string;
    assignedTo?: string;
    search?: string;
    dateFrom?: string;
    dateTo?: string;
    sortBy?: string;
    limit?: number;
    offset?: number;
  }): Promise<{ reports: BugReport[]; total: number }>;
  updateBugReport(id: string, data: Partial<BugReport>): Promise<BugReport | undefined>;
  createBugReportComment(data: InsertBugReportComment): Promise<BugReportComment>;
  getBugReportComments(bugReportId: string): Promise<BugReportComment[]>;
}

import { GroupSessionsMixin } from "./group-sessions.mixin";
import { ProviderMediaMixin } from "./provider-media.mixin";
import { PackagesMixin } from "./packages.mixin";
export class DatabaseStorage extends PackagesMixin implements IStorage {
  // Users
  async getUser(id: string): Promise<User | undefined> {
    const [user] = await db
      .select()
      .from(users)
      .where(and(eq(users.id, id), eq(users.isDeleted, false)));
    return user || undefined;
  }

  async getUserByEmail(email: string): Promise<User | undefined> {
    const normalized = String(email ?? "").trim().toLowerCase();
    if (!normalized) return undefined;
    const [user] = await db
      .select()
      .from(users)
      .where(and(sql`LOWER(TRIM(${users.email})) = ${normalized}`, eq(users.isDeleted, false)));
    return user || undefined;
  }

  async getUserByGoogleId(googleId: string): Promise<User | undefined> {
    const [user] = await db
      .select()
      .from(users)
      .where(and(eq(users.googleId, googleId), eq(users.isDeleted, false)));
    return user || undefined;
  }

  async getAllUsers(opts?: { limit?: number }): Promise<User[]> {
    return db
      .select()
      .from(users)
      .where(eq(users.isDeleted, false))
      .orderBy(desc(users.createdAt))
      .limit(Math.min(opts?.limit ?? 500, 500));
  }

  async getUsersByIds(ids: string[]): Promise<User[]> {
    if (ids.length === 0) return [];
    return db
      .select()
      .from(users)
      .where(inArray(users.id, ids));
  }

  async getUserListPaginated(opts?: {
    page?: number;
    limit?: number;
    search?: string;
    role?: string;
    countryCode?: string | null;
  }): Promise<{ rows: User[]; total: number }> {
    const pageSize = Math.min(opts?.limit ?? 50, 500);
    const offset = ((opts?.page ?? 1) - 1) * pageSize;
    const conditions: SQL[] = [eq(users.isDeleted, false)];

    if (opts?.countryCode) {
      // Admin-role exception: global_admin / legacy admin rows always visible regardless of country
      conditions.push(
        or(
          eq(users.countryCode as any, opts.countryCode),
          inArray(users.role as any, ["admin", "global_admin"]),
        )!,
      );
    }
    if (opts?.role) {
      conditions.push(eq(users.role as any, opts.role));
    }
    if (opts?.search?.trim()) {
      const q = `%${opts.search.trim().toLowerCase()}%`;
      conditions.push(
        or(
          sql`LOWER(${users.firstName}) LIKE ${q}`,
          sql`LOWER(${users.lastName}) LIKE ${q}`,
          sql`LOWER(${users.email}) LIKE ${q}`,
        )!,
      );
    }

    const where = and(...conditions);
    const [{ total }] = await db
      .select({ total: count() })
      .from(users)
      .where(where);
    const rows = await db
      .select()
      .from(users)
      .where(where)
      .orderBy(desc(users.createdAt))
      .limit(pageSize)
      .offset(offset);

    return { rows, total: Number(total) };
  }

  async createUser(insertUser: InsertUser): Promise<User> {
    const normalizedUser = {
      ...insertUser,
      email: String(insertUser.email ?? "").trim().toLowerCase(),
    };
    const [user] = await db.insert(users).values(normalizedUser).returning();
    return user;
  }

  async updateUser(id: string, data: Partial<User>): Promise<User | undefined> {
    const normalizedData =
      typeof data.email === "string"
        ? { ...data, email: data.email.trim().toLowerCase() }
        : data;
    const [user] = await db.update(users).set(normalizedData).where(eq(users.id, id)).returning();
    return user || undefined;
  }

  // Soft-deletes a user.
  // PRESERVED for historical/financial integrity: appointments, services,
  // invoices, payments, prescriptions, reviews, provider_earnings,
  // appointment_events, audit_logs, blog_posts, wallet, wallet_transactions,
  // support_tickets, time_slots, practitioners, packages.
  // REMOVED (purely personal/session data that should not linger): refresh
  // tokens, push subscriptions, notification queue/preferences/unread items,
  // saved providers, medical history, patient consents, AI conversations,
  // and all chat messages/conversations.
  // The user row itself is kept but flagged isDeleted=true and PII is
  // anonymized so existing foreign keys keep working while no one can ever
  // log in as them again.
  async deleteUser(id: string): Promise<void> {
    await db.transaction(async (tx) => {
      const providerRows = await tx
        .select({ id: providers.id })
        .from(providers)
        .where(eq(providers.userId, id));
      const providerIds = providerRows.map((r) => r.id);

      const idList = (arr: string[]) => sql.join(arr.map((v) => sql`${v}`), sql.raw(','));
      const provIn = providerIds.length ? sql`(${idList(providerIds)})` : null;

      // Personal/session data — safe to remove, contains no business value.
      await tx.execute(sql`DELETE FROM refresh_tokens WHERE user_id = ${id}`);
      await tx.execute(sql`DELETE FROM push_subscriptions WHERE user_id = ${id}`);
      await tx.execute(sql`DELETE FROM notification_preferences WHERE user_id = ${id}`);
      await tx.execute(sql`DELETE FROM notification_queue WHERE user_id = ${id}`);
      await tx.execute(sql`DELETE FROM notification_delivery_logs WHERE user_id = ${id}`);
      await tx.execute(sql`DELETE FROM user_notifications WHERE user_id = ${id}`);
      await tx.execute(sql`DELETE FROM patient_consents WHERE user_id = ${id}`);
      await tx.execute(sql`DELETE FROM saved_providers WHERE patient_id = ${id}`);
      await tx.execute(sql`DELETE FROM medical_history WHERE patient_id = ${id}`);
      await tx.execute(sql`DELETE FROM conversations WHERE user_id = ${id}`);

      // Chats — remove personal communication. Tickets are kept (business audit
      // trail) but their own messages stay since the ticket is preserved.
      await tx.execute(sql`DELETE FROM chat_messages WHERE conversation_id IN (SELECT id FROM chat_conversations WHERE patient_id = ${id})`);
      await tx.execute(sql`DELETE FROM chat_conversations WHERE patient_id = ${id}`);
      await tx.execute(sql`DELETE FROM chat_messages WHERE sender_id = ${id}`);
      await tx.execute(sql`DELETE FROM realtime_messages WHERE conversation_id IN (SELECT id FROM realtime_conversations WHERE participant1_id = ${id} OR participant2_id = ${id})`);
      await tx.execute(sql`DELETE FROM realtime_conversations WHERE participant1_id = ${id} OR participant2_id = ${id}`);
      await tx.execute(sql`DELETE FROM realtime_messages WHERE sender_id = ${id}`);

      if (providerIds.length) {
        await tx.execute(sql`DELETE FROM medical_history WHERE provider_id IN ${provIn}`);
        await tx.execute(sql`DELETE FROM saved_providers WHERE provider_id IN ${provIn}`);
        await tx.execute(sql`DELETE FROM chat_messages WHERE conversation_id IN (SELECT id FROM chat_conversations WHERE provider_id IN ${provIn})`);
        await tx.execute(sql`DELETE FROM chat_conversations WHERE provider_id IN ${provIn}`);
        // Future-availability cleanup so removed providers can't be booked.
        await tx.execute(sql`DELETE FROM time_slots WHERE provider_id IN ${provIn} AND is_booked = false AND date >= CURRENT_DATE`);
        // Mark services & provider as inactive so they disappear from search,
        // but the rows (and their links to past appointments/invoices) stay.
        await tx.execute(sql`UPDATE services SET is_active = false WHERE provider_id IN ${provIn}`);
        await tx.execute(sql`UPDATE providers SET is_active = false, status = 'inactive' WHERE id IN ${provIn}`);
      }

      // Anonymize personally-identifying info on the user row itself. Email is
      // rewritten to a deterministic placeholder so the unique constraint is
      // satisfied and a brand new user can sign up with the original address.
      await tx
        .update(users)
        .set({
          email: `deleted+${id}@deleted.local`,
          password: "",
          firstName: "Deleted",
          lastName: "User",
          phone: null,
          mobileNumber: null,
          avatarUrl: null,
          address: null,
          city: null,
          state: null,
          zipCode: null,
          savedLatitude: null,
          savedLongitude: null,
          gender: null,
          dateOfBirth: null,
          preferredPronouns: null,
          occupation: null,
          maritalStatus: null,
          socialNumber: null,
          emergencyContactName: null,
          emergencyContactPhone: null,
          emergencyContactRelation: null,
          bloodGroup: null,
          heightCm: null,
          weightKg: null,
          knownAllergies: null,
          medicalConditions: null,
          currentMedications: null,
          pastSurgeries: null,
          insuranceProvider: null,
          insurancePolicyNumber: null,
          primaryCarePhysician: null,
          googleCalendarId: null,
          googleAccessToken: null,
          googleRefreshToken: null,
          emailOtpHash: null,
          emailOtpExpiresAt: null,
          referralCode: null,
          isSuspended: true,
          suspensionReason: "Account deleted",
          isDeleted: true,
          deletedAt: new Date(),
        } as Partial<User>)
        .where(eq(users.id, id));
    });
  }

  // Hard-deletes a user record that has no business data attached. Used only
  // for unverified abandoned signups so the same email can be re-registered
  // cleanly. Do NOT use this on real users — call deleteUser instead.
  async purgeUnverifiedUser(id: string): Promise<void> {
    await db.transaction(async (tx) => {
      await tx.execute(sql`DELETE FROM refresh_tokens WHERE user_id = ${id}`);
      await tx.execute(sql`DELETE FROM push_subscriptions WHERE user_id = ${id}`);
      await tx.execute(sql`DELETE FROM notification_preferences WHERE user_id = ${id}`);
      await tx.execute(sql`DELETE FROM notification_queue WHERE user_id = ${id}`);
      await tx.execute(sql`DELETE FROM notification_delivery_logs WHERE user_id = ${id}`);
      await tx.execute(sql`DELETE FROM user_notifications WHERE user_id = ${id}`);
      await tx.execute(sql`DELETE FROM wallet_transactions WHERE user_id = ${id}`);
      await tx.execute(sql`DELETE FROM wallets WHERE user_id = ${id}`);
      await tx.execute(sql`DELETE FROM audit_logs WHERE user_id = ${id}`);
      await tx.delete(users).where(eq(users.id, id));
    });
  }

  async updateUserOtp(id: string, data: { 
    emailOtpHash: string | null; 
    emailOtpExpiresAt: Date | null; 
    otpAttempts: number; 
    lastOtpSentAt?: Date;
  }): Promise<void> {
    await db.update(users).set(data).where(eq(users.id, id));
  }

  async verifyUserEmail(id: string): Promise<void> {
    await db.update(users).set({ 
      isEmailVerified: true,
      emailOtpHash: null,
      emailOtpExpiresAt: null,
      otpAttempts: 0
    }).where(eq(users.id, id));
  }

  // Real-time Chat
  async getRealtimeConversations(userId: string): Promise<RealtimeConversation[]> {
    return db.select().from(realtimeConversations).where(
      or(eq(realtimeConversations.participant1Id, userId), eq(realtimeConversations.participant2Id, userId))
    );
  }

  async getRealtimeMessages(conversationId: string): Promise<RealtimeMessage[]> {
    return db.select().from(realtimeMessages).where(eq(realtimeMessages.conversationId, conversationId)).orderBy(asc(realtimeMessages.createdAt));
  }

  async createRealtimeMessage(message: any): Promise<RealtimeMessage> {
    const [msg] = await db.insert(realtimeMessages).values(message).returning();
    // Keep the conversation row's preview + timestamp in sync so the list view
    // shows the latest snippet instead of "No messages yet".
    try {
      const preview =
        message?.content?.toString().slice(0, 200) ||
        (message?.voiceNoteUrl ? "🎤 Voice note" : message?.attachmentName ? `📎 ${message.attachmentName}` : "");
      await db
        .update(realtimeConversations)
        .set({ lastMessage: preview, lastMessageAt: msg.createdAt ?? new Date() })
        .where(eq(realtimeConversations.id, message.conversationId));
    } catch {
      // best-effort: never let preview update break the message insert path
    }
    return msg;
  }

  async getOrCreateRealtimeConversation(p1: string, p2: string, opts?: { appointmentId?: string; contextType?: string }): Promise<RealtimeConversation> {
    // If appointmentId given, first look for an existing conversation already linked to it
    if (opts?.appointmentId) {
      const [byAppt] = await db.select().from(realtimeConversations)
        .where(eq(realtimeConversations.appointmentId, opts.appointmentId));
      if (byAppt) return byAppt;
    }
    const [existing] = await db.select().from(realtimeConversations).where(
      or(
        and(eq(realtimeConversations.participant1Id, p1), eq(realtimeConversations.participant2Id, p2)),
        and(eq(realtimeConversations.participant1Id, p2), eq(realtimeConversations.participant2Id, p1))
      )
    );
    if (existing) {
      // Always update to the latest appointment so the conversation context
      // reflects the most recent booking between this patient–provider pair.
      if (opts?.appointmentId && existing.appointmentId !== opts.appointmentId) {
        const [updated] = await db.update(realtimeConversations)
          .set({
            appointmentId: opts.appointmentId,
            contextType: opts.contextType ?? "appointment",
            lockedAt: null,
          })
          .where(eq(realtimeConversations.id, existing.id))
          .returning();
        return updated;
      }
      return existing;
    }
    const [created] = await db.insert(realtimeConversations).values({
      participant1Id: p1,
      participant2Id: p2,
      appointmentId: opts?.appointmentId ?? null,
      contextType: opts?.contextType ?? (opts?.appointmentId ? "appointment" : "general"),
    } as any).returning();
    return created;
  }

  async editRealtimeMessage(messageId: string, newContent: string, editorId: string): Promise<RealtimeMessage> {
    const [current] = await db.select().from(realtimeMessages).where(eq(realtimeMessages.id, messageId));
    if (!current) throw new Error("Message not found");
    await db.insert(messageEditHistory).values({
      messageId,
      previousContent: current.content,
      editedBy: editorId,
    });
    const [updated] = await db.update(realtimeMessages)
      .set({ content: newContent, isEdited: true, editedAt: new Date() })
      .where(eq(realtimeMessages.id, messageId))
      .returning();
    return updated;
  }

  async getMessageEditHistory(messageId: string): Promise<any[]> {
    return db.select().from(messageEditHistory)
      .where(eq(messageEditHistory.messageId, messageId))
      .orderBy(asc(messageEditHistory.editedAt));
  }

  async getConversationForAppointment(appointmentId: string): Promise<RealtimeConversation | undefined> {
    const [c] = await db.select().from(realtimeConversations)
      .where(eq(realtimeConversations.appointmentId, appointmentId));
    return c ?? undefined;
  }

  async lockConversation(conversationId: string, lockedAt: Date): Promise<void> {
    await db.update(realtimeConversations)
      .set({ lockedAt })
      .where(eq(realtimeConversations.id, conversationId));
  }

  // AI Chat
  async getConversation(id: string): Promise<ChatConversation | undefined> {
    const [conv] = await db.select().from(chatConversations).where(eq(chatConversations.id, id));
    return conv || undefined;
  }

  async getAllConversations(): Promise<ChatConversation[]> {
    return db.select().from(chatConversations).orderBy(desc(chatConversations.createdAt));
  }

  async createConversation(title: string): Promise<any> {
    const [conv] = await db.insert(chatConversations).values({ patientId: "", providerId: "" } as any).returning();
    return conv;
  }

  async deleteConversation(id: string): Promise<void> {
    await db.delete(chatConversations).where(eq(chatConversations.id, id));
  }

  async getMessagesByConversation(conversationId: string): Promise<ChatMessage[]> {
    return db.select().from(chatMessages).where(eq(chatMessages.conversationId, conversationId)).orderBy(asc(chatMessages.createdAt));
  }

  async createMessage(conversationId: string, role: string, content: string): Promise<any> {
    const [msg] = await db.insert(chatMessages).values({ conversationId, senderId: "", content }).returning();
    return msg;
  }

  // Providers
  async getProvider(id: string): Promise<Provider | undefined> {
    const [provider] = await db.select().from(providers).where(eq(providers.id, id));
    return provider || undefined;
  }

  async getProviderByUserId(userId: string): Promise<Provider | undefined> {
    const [provider] = await db.select().from(providers).where(eq(providers.userId, userId));
    return provider || undefined;
  }

  async getProviderWithUser(id: string): Promise<ProviderWithUser | undefined> {
    const result = await db
      .select()
      .from(providers)
      .innerJoin(users, eq(providers.userId, users.id))
      .where(eq(providers.id, id));

    if (result.length === 0) return undefined;

    return {
      ...result[0].providers,
      user: result[0].users,
    };
  }

  async getProviderWithServices(id: string): Promise<ProviderWithServices | undefined> {
    const providerWithUser = await this.getProviderWithUser(id);
    if (!providerWithUser) return undefined;
    
    // Direct query to services table joined with sub_services
    const rows = await db
      .select()
      .from(services)
      .leftJoin(subServices, eq(services.subServiceId, subServices.id))
      .where(eq(services.providerId, id));

    const providerServices = rows.map(r => ({
      ...r.services,
      subService: r.sub_services || undefined,
    }));

    return {
      ...providerWithUser,
      services: providerServices as any,
    };
  }

  async getAllProviders(opts?: { countryCode?: "HU" | "IR" | null; limit?: number }): Promise<ProviderWithUser[]> {
    const MAX_LIMIT = 500;
    const effectiveLimit = Math.min(opts?.limit ?? MAX_LIMIT, MAX_LIMIT);

    const baseQuery = db
      .select()
      .from(providers)
      .innerJoin(users, eq(providers.userId, users.id));

    const result = opts?.countryCode
      ? await baseQuery.where(eq(providers.countryCode, opts.countryCode)).orderBy(desc(providers.createdAt)).limit(effectiveLimit)
      : await baseQuery.orderBy(desc(providers.createdAt)).limit(effectiveLimit);

    return result.map(r => ({
      ...r.providers,
      user: r.users,
    }));
  }

  async searchProviders(opts: { q?: string; type?: string; city?: string; verifiedOnly?: boolean; approvedOnly?: boolean; minRating?: number; countryCode?: "HU" | "IR" | null; limit?: number; offset?: number; homeVisit?: boolean; online?: boolean; priceMin?: number; priceMax?: number; priceBoundsByCurrency?: Record<string, { min?: number; max?: number }> }): Promise<{ rows: ProviderWithUser[]; total: number }> {
    const _searchStart = Date.now();
    const pageLimit = Math.min(opts.limit ?? 20, 100);
    const pageOffset = opts.offset ?? 0;

    // ── Multi-word cross-field search path (when a query term is present) ────
    // Splits the query into words and requires EVERY word to match across the
    // combined provider profile (name, title, clinic, specialty, city, bio,
    // languages, address) and active services/sub-services/catalog (EN/HU/FA)/
    // categories. Country isolation is always evaluated first.
    if (opts.q && opts.q.trim().length > 0) {
      const q = opts.q.trim();
      const rawTokens = q
        .toLowerCase()
        .split(/[\s,;/|]+/)
        .map((t) => t.trim())
        .filter((t) => t.length >= 1);
      const tokens = Array.from(new Set(rawTokens)).slice(0, 8);
      const escapeLike = (s: string) => s.replace(/[\\%_]/g, "\\$&");

      const structConds: string[] = [];
      const params: unknown[] = [];

      // Country isolation — always first
      if (opts.countryCode) {
        params.push(opts.countryCode);
        structConds.push(`p.country_code = $${params.length}`);
      }
      if (opts.type && opts.type !== "all") {
        params.push(opts.type);
        structConds.push(`p.provider_type = $${params.length}`);
      }
      if (opts.city && opts.city.trim()) {
        const cityTokens = opts.city
          .trim()
          .split(/[\s,]+/)
          .filter(Boolean)
          .slice(0, 5);
        for (const ct of cityTokens) {
          params.push(`%${escapeLike(ct)}%`);
          const cp = `$${params.length}`;
          structConds.push(
            `(COALESCE(p.city, '') ILIKE ${cp} ESCAPE '\\' OR COALESCE(u.city, '') ILIKE ${cp} ESCAPE '\\' OR COALESCE(p.clinic_formatted_address, '') ILIKE ${cp} ESCAPE '\\' OR COALESCE(p.business_address, '') ILIKE ${cp} ESCAPE '\\')`,
          );
        }
      }
      if (opts.verifiedOnly) {
        structConds.push(`p.is_verified = true`);
      }
      if (opts.approvedOnly) {
        structConds.push(`p.status IN ('approved', 'active')`);
      }
      if (opts.minRating && opts.minRating > 0) {
        params.push(opts.minRating);
        structConds.push(`p.rating::numeric >= $${params.length}`);
      }
      if (opts.homeVisit) {
        structConds.push(`EXISTS (
          SELECT 1 FROM services s
           WHERE s.provider_id = p.id AND s.is_active = true
             AND s.location_mode IN ('home_only','both','home_online','all')
        )`);
      }
      if (opts.online) {
        structConds.push(`EXISTS (
          SELECT 1 FROM services s
           WHERE s.provider_id = p.id AND s.is_active = true
             AND s.location_mode IN ('online_only','both','clinic_online','home_online','all')
        )`);
      }
      if (opts.priceBoundsByCurrency && Object.keys(opts.priceBoundsByCurrency).length > 0) {
        const curClauses: string[] = [];
        for (const [cur, bounds] of Object.entries(opts.priceBoundsByCurrency)) {
          const checks: string[] = [];
          params.push(cur);
          checks.push(`UPPER(COALESCE(s.currency, CASE s.country_code::text WHEN 'IR' THEN 'IRR' WHEN 'HU' THEN 'HUF' ELSE 'USD' END)) = $${params.length}`);
          if (bounds.min != null && Number.isFinite(bounds.min)) {
            params.push(bounds.min);
            checks.push(`s.price::numeric >= $${params.length}`);
          }
          if (bounds.max != null && Number.isFinite(bounds.max)) {
            params.push(bounds.max);
            checks.push(`s.price::numeric <= $${params.length}`);
          }
          curClauses.push(`(${checks.join(" AND ")})`);
        }
        structConds.push(`EXISTS (SELECT 1 FROM services s WHERE s.provider_id = p.id AND s.is_active = true AND (${curClauses.join(" OR ")}))`);
      } else if ((opts.priceMin != null && Number.isFinite(opts.priceMin)) ||
          (opts.priceMax != null && Number.isFinite(opts.priceMax))) {
        const priceConds = ["s.provider_id = p.id", "s.is_active = true"];
        if (opts.priceMin != null && Number.isFinite(opts.priceMin)) {
          params.push(opts.priceMin);
          priceConds.push(`s.price::numeric >= $${params.length}`);
        }
        if (opts.priceMax != null && Number.isFinite(opts.priceMax)) {
          params.push(opts.priceMax);
          priceConds.push(`s.price::numeric <= $${params.length}`);
        }
        structConds.push(`EXISTS (SELECT 1 FROM services s WHERE ${priceConds.join(" AND ")})`);
      }

      // Build cross-field token AND conditions first so countParams contains
      // ONLY parameters actually referenced in WHERE.
      const effectiveTokens = tokens.length > 0 ? tokens : [q];
      const tokenParams: string[] = [];
      const tokenServiceSqls: string[] = [];

      for (const tok of effectiveTokens) {
        params.push(`%${escapeLike(tok)}%`);
        const tp = `$${params.length}`;
        tokenParams.push(tp);

        const serviceExistsSql = `EXISTS (
          SELECT 1 FROM services s
            LEFT JOIN sub_services ss ON ss.id = s.sub_service_id
            LEFT JOIN catalog_services cs ON cs.id = ss.catalog_service_id
            LEFT JOIN categories cat ON cat.id = cs.category_id
           WHERE s.provider_id = p.id
             AND s.is_active = true
             AND (
               COALESCE(s.name, '') ILIKE ${tp} ESCAPE '\\'
               OR COALESCE(s.description, '') ILIKE ${tp} ESCAPE '\\'
               OR COALESCE(ss.name, '') ILIKE ${tp} ESCAPE '\\'
               OR COALESCE(cs.name, '') ILIKE ${tp} ESCAPE '\\'
               OR COALESCE(cs.name_en, '') ILIKE ${tp} ESCAPE '\\'
               OR COALESCE(cs.name_hu, '') ILIKE ${tp} ESCAPE '\\'
               OR COALESCE(cs.name_fa, '') ILIKE ${tp} ESCAPE '\\'
               OR COALESCE(cat.name, '') ILIKE ${tp} ESCAPE '\\'
             )
        )`;
        tokenServiceSqls.push(serviceExistsSql);

        // Every token must match at least one searchable provider/service field
        structConds.push(`(
          COALESCE(u.first_name, '') ILIKE ${tp} ESCAPE '\\'
          OR COALESCE(u.last_name, '') ILIKE ${tp} ESCAPE '\\'
          OR COALESCE(p.professional_title, '') ILIKE ${tp} ESCAPE '\\'
          OR COALESCE(p.clinic_name, '') ILIKE ${tp} ESCAPE '\\'
          OR COALESCE(p.specialization, '') ILIKE ${tp} ESCAPE '\\'
          OR REPLACE(COALESCE(p.provider_type, ''), '_', ' ') ILIKE ${tp} ESCAPE '\\'
          OR COALESCE(p.bio, '') ILIKE ${tp} ESCAPE '\\'
          OR COALESCE(p.city, '') ILIKE ${tp} ESCAPE '\\'
          OR COALESCE(u.city, '') ILIKE ${tp} ESCAPE '\\'
          OR COALESCE(p.clinic_formatted_address, '') ILIKE ${tp} ESCAPE '\\'
          OR COALESCE(p.business_address, '') ILIKE ${tp} ESCAPE '\\'
          OR COALESCE(array_to_string(p.languages, ' '), '') ILIKE ${tp} ESCAPE '\\'
          OR ${serviceExistsSql}
        )`);
      }

      const whereSQL = structConds.length > 0 ? `WHERE ${structConds.join(" AND ")}` : "";
      const countParams = [...params];

      // Now add SELECT-only ranking phrase + pagination params
      params.push(`%${escapeLike(q)}%`);
      const phraseParam = `$${params.length}`;

      const scoreParts: string[] = [
        `(CASE WHEN (COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')) ILIKE ${phraseParam} ESCAPE '\\' THEN 12 ELSE 0 END)`,
        `(CASE WHEN COALESCE(p.clinic_name, '') ILIKE ${phraseParam} ESCAPE '\\' THEN 10 ELSE 0 END)`,
        `(CASE WHEN COALESCE(p.specialization, '') ILIKE ${phraseParam} ESCAPE '\\' THEN 10 ELSE 0 END)`,
      ];
      for (let i = 0; i < tokenParams.length; i++) {
        const tp = tokenParams[i];
        const serviceExistsSql = tokenServiceSqls[i];
        scoreParts.push(
          `(CASE WHEN COALESCE(u.first_name, '') ILIKE ${tp} ESCAPE '\\' OR COALESCE(u.last_name, '') ILIKE ${tp} ESCAPE '\\' THEN 5 ELSE 0 END)`,
          `(CASE WHEN COALESCE(p.specialization, '') ILIKE ${tp} ESCAPE '\\' OR COALESCE(p.clinic_name, '') ILIKE ${tp} ESCAPE '\\' OR REPLACE(COALESCE(p.provider_type, ''), '_', ' ') ILIKE ${tp} ESCAPE '\\' THEN 4 ELSE 0 END)`,
          `(CASE WHEN ${serviceExistsSql} THEN 4 ELSE 0 END)`,
          `(CASE WHEN COALESCE(p.city, '') ILIKE ${tp} ESCAPE '\\' OR COALESCE(u.city, '') ILIKE ${tp} ESCAPE '\\' OR COALESCE(array_to_string(p.languages, ' '), '') ILIKE ${tp} ESCAPE '\\' THEN 2 ELSE 0 END)`,
          `(CASE WHEN COALESCE(p.bio, '') ILIKE ${tp} ESCAPE '\\' THEN 1 ELSE 0 END)`,
        );
      }

      const rankExpr = `(${scoreParts.join(" + ")})`;

      // Pagination params
      params.push(pageLimit);
      const limitParam = `$${params.length}`;
      params.push(pageOffset);
      const offsetParam = `$${params.length}`;

      const dataSQL = `
        SELECT
          p.*,
          u.id            AS u_id,
          u.email         AS u_email,
          u.first_name    AS u_first_name,
          u.last_name     AS u_last_name,
          u.phone         AS u_phone,
          u.role          AS u_role,
          u.country_code  AS u_country_code,
          u.city          AS u_city,
          u.avatar_url    AS u_avatar_url,
          u.date_of_birth AS u_date_of_birth,
          u.gender        AS u_gender,
          u.language_preference AS u_language_preference,
          (NOT COALESCE(u.is_suspended, false) AND NOT COALESCE(u.is_deleted, false)) AS u_is_active,
          u.created_at    AS u_created_at,
          ${rankExpr} AS _rank
        FROM providers p
        INNER JOIN users u ON u.id = p.user_id
        ${whereSQL}
        ORDER BY
          _rank DESC,
          p.is_verified DESC,
          p.rating DESC
        LIMIT ${limitParam} OFFSET ${offsetParam}
      `;

      const countSQL = `
        SELECT count(*)::int AS total
        FROM providers p
        INNER JOIN users u ON u.id = p.user_id
        ${whereSQL}
      `;

      const [dataResult, countResult] = await Promise.all([
        pool.query(dataSQL, params),
        pool.query(countSQL, countParams),
      ]);

      const total = countResult.rows[0]?.total ?? 0;
      const durationMs = Date.now() - _searchStart;
      if (durationMs > 300) {
        console.warn(`[storage] searchProviders (multi-word) slow: ${durationMs}ms q="${q}" country=${opts.countryCode ?? "any"}`);
      }

      const rows: ProviderWithUser[] = dataResult.rows.map((r: any) => {
        const { u_id, u_email, u_first_name, u_last_name, u_phone, u_role,
                u_country_code, u_city, u_avatar_url, u_date_of_birth, u_gender,
                u_language_preference, u_is_active, u_created_at, _rank,
                search_vector,
                ...providerCols } = r;
        return {
          ...providerCols,
          user: {
            id: u_id, email: u_email, firstName: u_first_name, lastName: u_last_name,
            phone: u_phone, role: u_role, countryCode: u_country_code, city: u_city,
            avatarUrl: u_avatar_url, dateOfBirth: u_date_of_birth, gender: u_gender,
            language: u_language_preference, languagePreference: u_language_preference,
            isActive: u_is_active, createdAt: u_created_at,
          } as any,
        };
      });

      return { rows, total };
    }

    // ── Structural filter path (no query term — type/city/verifiedOnly only) ──
    // Uses Drizzle ORM with B-tree indexes; no FTS overhead for unqualified
    // listing requests. Country isolation is still the first condition.
    const conds: any[] = [];
    if (opts.countryCode) {
      conds.push(eq(providers.countryCode, opts.countryCode));
    }
    if (opts.type && opts.type !== "all") {
      conds.push(eq(providers.providerType, opts.type));
    }
    if (opts.city) {
      conds.push(or(ilike(providers.city, `%${opts.city}%`), ilike(users.city, `%${opts.city}%`)));
    }
    if (opts.verifiedOnly) {
      conds.push(eq(providers.isVerified, true));
    }
    if (opts.approvedOnly) {
      // Uses isProviderApproved logic — see server/lib/provider-visibility.ts
      conds.push(sql`${providers.status} IN ('approved', 'active')`);
    }
    if (opts.minRating && opts.minRating > 0) {
      conds.push(sql`${providers.rating}::numeric >= ${opts.minRating}`);
    }
    if (opts.homeVisit) {
      conds.push(sql`EXISTS (
        SELECT 1 FROM services s
         WHERE s.provider_id = ${providers.id} AND s.is_active = true
           AND s.location_mode IN ('home_only','both','home_online','all')
      )`);
    }
    if (opts.online) {
      conds.push(sql`EXISTS (
        SELECT 1 FROM services s
         WHERE s.provider_id = ${providers.id} AND s.is_active = true
           AND s.location_mode IN ('online_only','both','clinic_online','home_online','all')
      )`);
    }
    if (opts.priceBoundsByCurrency && Object.keys(opts.priceBoundsByCurrency).length > 0) {
      const branches = Object.entries(opts.priceBoundsByCurrency).map(([cur, bounds]) =>
        sql`(UPPER(COALESCE(s.currency, CASE s.country_code::text WHEN 'IR' THEN 'IRR' WHEN 'HU' THEN 'HUF' ELSE 'USD' END)) = ${cur} ${bounds.min != null && Number.isFinite(bounds.min) ? sql`AND s.price::numeric >= ${bounds.min}` : sql``} ${bounds.max != null && Number.isFinite(bounds.max) ? sql`AND s.price::numeric <= ${bounds.max}` : sql``})`
      );
      conds.push(sql`EXISTS (
        SELECT 1 FROM services s
         WHERE s.provider_id = ${providers.id} AND s.is_active = true
           AND (${sql.join(branches, sql` OR `)})
      )`);
    } else if ((opts.priceMin != null && Number.isFinite(opts.priceMin)) ||
        (opts.priceMax != null && Number.isFinite(opts.priceMax))) {
      conds.push(sql`EXISTS (
        SELECT 1 FROM services s
         WHERE s.provider_id = ${providers.id} AND s.is_active = true
           ${opts.priceMin != null && Number.isFinite(opts.priceMin) ? sql`AND s.price::numeric >= ${opts.priceMin}` : sql``}
           ${opts.priceMax != null && Number.isFinite(opts.priceMax) ? sql`AND s.price::numeric <= ${opts.priceMax}` : sql``}
      )`);
    }

    const whereClause = conds.length > 0 ? and(...conds) : undefined;
    const orderClause = [desc(providers.isVerified), desc(providers.rating), desc(providers.createdAt)];

    const baseQuery = db.select().from(providers).innerJoin(users, eq(providers.userId, users.id));
    const countQuery = db.select({ count: sql<number>`count(*)::int` }).from(providers).innerJoin(users, eq(providers.userId, users.id));

    const [result, countResult] = await Promise.all([
      (whereClause
        ? baseQuery.where(whereClause).orderBy(...orderClause)
        : baseQuery.orderBy(...orderClause)
      ).limit(pageLimit).offset(pageOffset),
      whereClause ? countQuery.where(whereClause) : countQuery,
    ]);

    const total = countResult[0]?.count ?? 0;
    const durationMs = Date.now() - _searchStart;
    if (durationMs > 500) {
      console.warn(`[storage] searchProviders (filter) slow: ${durationMs}ms country=${opts.countryCode ?? "any"}`);
    }

    return {
      rows: result.map(r => ({ ...r.providers, user: r.users })),
      total,
    };
  }

  async createProvider(insertProvider: InsertProvider): Promise<Provider> {
    const [provider] = await db.insert(providers).values(insertProvider).returning();
    return provider;
  }

  async updateProvider(id: string, data: Partial<InsertProvider>): Promise<Provider | undefined> {
    const [provider] = await db.update(providers).set(data).where(eq(providers.id, id)).returning();
    return provider || undefined;
  }

  async deleteProvider(id: string): Promise<void> {
    await db.delete(providers).where(eq(providers.id, id));
  }

  // Services
  async getService(id: string): Promise<Service | undefined> {
    const [service] = await db.select().from(services).where(eq(services.id, id));
    return service || undefined;
  }

  async getServicesByProvider(providerId: string): Promise<Service[]> {
    return db.select().from(services).where(eq(services.providerId, providerId));
  }

  async createService(service: InsertService): Promise<Service> {
    const [newService] = await db.insert(services).values(service).returning();
    return newService;
  }

  async assignSubServicesToProvider(
    providerId: string,
    subServiceIds: string[],
  ): Promise<{ assigned: Service[]; skipped: { subServiceId: string; reason: string }[] }> {
    const assigned: Service[] = [];
    const skipped: { subServiceId: string; reason: string }[] = [];

    // Batch fetch already-linked service sub-ids for this provider (1 query)
    const existing = await db
      .select({ id: services.id, subServiceId: services.subServiceId })
      .from(services)
      .where(eq(services.providerId, providerId));
    const alreadyLinked = new Set(existing.map((r) => r.subServiceId).filter(Boolean) as string[]);

    // Batch fetch all requested sub-services in one query — avoids N getSubService() calls
    const candidateIds = subServiceIds.filter((id) => !alreadyLinked.has(id));
    const fetchedSubs = candidateIds.length > 0
      ? await db.select().from(subServices).where(inArray(subServices.id, candidateIds))
      : [];
    const subMap = new Map(fetchedSubs.map((s) => [s.id, s]));

    for (const subServiceId of subServiceIds) {
      if (alreadyLinked.has(subServiceId)) {
        skipped.push({ subServiceId, reason: "already_assigned" });
        continue;
      }
      const sub = subMap.get(subServiceId);
      if (!sub) {
        skipped.push({ subServiceId, reason: "sub_service_not_found" });
        continue;
      }
      if (sub.deletedAt || sub.isActive === false) {
        skipped.push({ subServiceId, reason: "sub_service_inactive" });
        continue;
      }
      try {
        // Fetch provider country once to set the correct native currency inline.
        const providerRecord = await db.query.providers.findFirst({ where: (p: any, { eq }: any) => eq(p.id, providerId) });
        const provCountry = (providerRecord as any)?.countryCode ?? null;
        const subSvcCurrency = nativeCurrencyForCountry(provCountry);
        const [created] = await db
          .insert(services)
          .values({
            providerId,
            subServiceId: sub.id,
            name: sub.name,
            description: sub.description ?? null,
            duration: sub.durationMinutes ?? 30,
            price: sub.basePrice ?? "0.00",
            isActive: true,
            currency: subSvcCurrency,
          } as InsertService)
          .returning();
        assigned.push(created);
        alreadyLinked.add(sub.id);
      } catch (e: any) {
        skipped.push({ subServiceId, reason: e?.message || "insert_failed" });
      }
    }
    return { assigned, skipped };
  }

  async updateService(id: string, data: Partial<InsertService>, opts?: { changedBy?: string; reason?: string }): Promise<Service | undefined> {
    const PRICE_FIELDS = ["price", "homeVisitFee", "clinicFee", "telemedicineFee", "emergencyFee", "platformFeeOverride"] as const;
    const priceChanged = PRICE_FIELDS.some(f => Object.prototype.hasOwnProperty.call(data, f));
    let prev: Service | undefined;
    if (priceChanged) {
      const [p] = await db.select().from(services).where(eq(services.id, id));
      prev = p;
    }
    const [updatedService] = await db.update(services).set({ ...data, updatedAt: new Date() } as any).where(eq(services.id, id)).returning();
    if (priceChanged && prev && updatedService) {
      const anyDelta = PRICE_FIELDS.some(f => String((prev as any)[f] ?? "") !== String((updatedService as any)[f] ?? ""));
      if (anyDelta) {
        try {
          await db.insert(servicePriceHistory).values({
            serviceId: id,
            price: updatedService.price,
            homeVisitFee: (updatedService as any).homeVisitFee ?? "0.00",
            clinicFee: (updatedService as any).clinicFee ?? "0.00",
            telemedicineFee: (updatedService as any).telemedicineFee ?? "0.00",
            emergencyFee: (updatedService as any).emergencyFee ?? "0.00",
            platformFeeOverride: (updatedService as any).platformFeeOverride ?? null,
            changedBy: opts?.changedBy ?? null,
            reason: opts?.reason ?? null,
          } as any);
        } catch (e) {
          console.error("[price-history] insert failed", e);
        }
      }
    }
    return updatedService || undefined;
  }

  async deleteService(id: string, opts?: { force?: boolean }): Promise<{ ok: true; soft: boolean } | { ok: false; reason: string; appointmentCount: number }> {
    const [appt] = await db.select({ c: sql<number>`count(*)::int` }).from(appointments).where(eq(appointments.serviceId, id));
    const apptCount = Number(appt?.c || 0);
    if (apptCount > 0 && !opts?.force) {
      await db.update(services).set({ isActive: false, deletedAt: new Date(), updatedAt: new Date() } as any).where(eq(services.id, id));
      return { ok: true, soft: true };
    }
    if (opts?.force || apptCount === 0) {
      try {
        await db.delete(services).where(eq(services.id, id));
        return { ok: true, soft: false };
      } catch {
        await db.update(services).set({ isActive: false, deletedAt: new Date(), updatedAt: new Date() } as any).where(eq(services.id, id));
        return { ok: true, soft: true };
      }
    }
    return { ok: false, reason: "in_use", appointmentCount: apptCount };
  }

  async restoreService(id: string): Promise<Service | undefined> {
    const [s] = await db.update(services).set({ isActive: true, deletedAt: null, updatedAt: new Date() } as any).where(eq(services.id, id)).returning();
    return s || undefined;
  }

  async getServicePriceHistory(serviceId: string): Promise<any[]> {
    const rows = await db
      .select({
        id: servicePriceHistory.id,
        serviceId: servicePriceHistory.serviceId,
        price: servicePriceHistory.price,
        homeVisitFee: servicePriceHistory.homeVisitFee,
        clinicFee: servicePriceHistory.clinicFee,
        telemedicineFee: servicePriceHistory.telemedicineFee,
        emergencyFee: servicePriceHistory.emergencyFee,
        platformFeeOverride: servicePriceHistory.platformFeeOverride,
        reason: servicePriceHistory.reason,
        changedAt: servicePriceHistory.changedAt,
        changedBy: servicePriceHistory.changedBy,
        changedByFirstName: users.firstName,
        changedByLastName: users.lastName,
        changedByEmail: users.email,
        changedByRole: users.role,
      })
      .from(servicePriceHistory)
      .leftJoin(users, eq(servicePriceHistory.changedBy, users.id))
      .where(eq(servicePriceHistory.serviceId, serviceId))
      .orderBy(desc(servicePriceHistory.changedAt));
    return rows;
  }

  // Service Packages
  async getServicePackage(id: string): Promise<ServicePackageWithServices | undefined> {
    await runServicePackagesAndRequestsMigration().catch(() => {});
    const [pkg] = await db.select().from(servicePackages).where(eq(servicePackages.id, id));
    if (!pkg) return undefined;
    const links = await db
      .select()
      .from(packageServices)
      .where(eq(packageServices.packageId, id))
      .orderBy(asc(packageServices.sortOrder));
    const serviceIds = links.map(l => l.serviceId);
    let pkgServices: any[] = [];
    if (serviceIds.length) {
      const rows = await db
        .select()
        .from(services)
        .leftJoin(subServices, eq(services.subServiceId, subServices.id))
        .where(inArray(services.id, serviceIds));
      const svcMap = new Map(
        rows.map(r => [
          r.services.id,
          { ...r.services, subService: r.sub_services || undefined },
        ]),
      );
      pkgServices = links.map(l => svcMap.get(l.serviceId)).filter(Boolean);
    }
    return { ...pkg, services: pkgServices };
  }

  async getPackagesByProvider(providerId: string, opts?: { activeOnly?: boolean }): Promise<ServicePackageWithServices[]> {
    await runServicePackagesAndRequestsMigration().catch(() => {});
    const conds: SQL[] = [eq(servicePackages.providerId, providerId)];
    if (opts?.activeOnly) {
      conds.push(or(eq(servicePackages.isActive, true), isNull(servicePackages.isActive))!);
    }
    const pkgs = await db
      .select()
      .from(servicePackages)
      .where(and(...conds))
      .orderBy(servicePackages.sortOrder, servicePackages.createdAt);
    if (!pkgs.length) return [];
    const pkgIds = pkgs.map(p => p.id);
    const links = await db
      .select()
      .from(packageServices)
      .where(inArray(packageServices.packageId, pkgIds))
      .orderBy(asc(packageServices.sortOrder));
    const serviceIds = Array.from(new Set(links.map(l => l.serviceId)));
    const rows = serviceIds.length
      ? await db
          .select()
          .from(services)
          .leftJoin(subServices, eq(services.subServiceId, subServices.id))
          .where(inArray(services.id, serviceIds))
      : [];
    const svcMap = new Map(
      rows.map(r => [
        r.services.id,
        { ...r.services, subService: r.sub_services || undefined },
      ]),
    );
    return pkgs.map(p => ({
      ...p,
      services: links
        .filter(l => l.packageId === p.id)
        .map(l => svcMap.get(l.serviceId))
        .filter((s): s is any => !!s),
    }));
  }

  async createServicePackage(pkg: InsertServicePackage, serviceIds: string[]): Promise<ServicePackageWithServices> {
    const [created] = await db.insert(servicePackages).values(pkg).returning();
    if (serviceIds.length) {
      await db.insert(packageServices).values(
        serviceIds.map((serviceId, idx) => ({ packageId: created.id, serviceId, sortOrder: idx }))
      );
    }
    return (await this.getServicePackage(created.id))!;
  }

  async updateServicePackage(id: string, data: Partial<InsertServicePackage>, serviceIds?: string[]): Promise<ServicePackageWithServices | undefined> {
    const [updated] = await db.update(servicePackages)
      .set({ ...data, updatedAt: new Date() })
      .where(eq(servicePackages.id, id))
      .returning();
    if (!updated) return undefined;
    if (serviceIds) {
      await db.delete(packageServices).where(eq(packageServices.packageId, id));
      if (serviceIds.length) {
        await db.insert(packageServices).values(
          serviceIds.map((serviceId, idx) => ({ packageId: id, serviceId, sortOrder: idx }))
        );
      }
    }
    return await this.getServicePackage(id);
  }

  async deleteServicePackage(id: string): Promise<void> {
    await db.delete(servicePackages).where(eq(servicePackages.id, id));
  }

  // Practitioners (Extended)
  async getPractitioner(id: string): Promise<Practitioner | undefined> {
    const [result] = await db.select().from(practitioners).where(eq(practitioners.id, id));
    return result || undefined;
  }

  async getPractitionersByProvider(providerId: string): Promise<Practitioner[]> {
    return db.select().from(practitioners).where(eq(practitioners.providerId, providerId));
  }

  async createPractitioner(practitioner: InsertPractitioner): Promise<Practitioner> {
    const [result] = await db.insert(practitioners).values(practitioner).returning();
    return result;
  }

  async updatePractitioner(id: string, data: Partial<InsertPractitioner>): Promise<Practitioner | undefined> {
    const [result] = await db.update(practitioners).set(data).where(eq(practitioners.id, id)).returning();
    return result || undefined;
  }

  async deletePractitioner(id: string): Promise<void> {
    await db.delete(servicePractitioners).where(eq(servicePractitioners.practitionerId, id));
    await db.delete(practitioners).where(eq(practitioners.id, id));
  }

  async getPractitionerSchedule(practitionerId: string): Promise<PractitionerSchedule | undefined> {
    const [result] = await db
      .select()
      .from(practitionerSchedules)
      .where(and(
        eq(practitionerSchedules.practitionerId, practitionerId),
        eq(practitionerSchedules.isActive, true),
      ))
      .limit(1);
    return result || undefined;
  }

  async upsertPractitionerSchedule(
    practitionerId: string,
    weeklySchedule: Record<string, unknown>,
  ): Promise<PractitionerSchedule> {
    const existing = await this.getPractitionerSchedule(practitionerId);
    if (existing) {
      const [updated] = await db
        .update(practitionerSchedules)
        .set({ weeklySchedule, updatedAt: new Date() })
        .where(eq(practitionerSchedules.id, existing.id))
        .returning();
      return updated;
    }
    const [created] = await db
      .insert(practitionerSchedules)
      .values({ practitionerId, weeklySchedule, isActive: true })
      .returning();
    return created;
  }

  // Service Practitioners
  async getServicePractitioners(serviceId: string): Promise<(ServicePractitioner & { practitioner: Practitioner })[]> {
    const results = await db
      .select()
      .from(servicePractitioners)
      .innerJoin(practitioners, eq(servicePractitioners.practitionerId, practitioners.id))
      .where(eq(servicePractitioners.serviceId, serviceId));
    
    return results.map(r => ({
      ...r.service_practitioners,
      practitioner: r.practitioners
    }));
  }

  async getPractitionerServices(practitionerId: string): Promise<(ServicePractitioner & { service: Pick<Service, 'id' | 'name' | 'price'> })[]> {
    const results = await db
      .select()
      .from(servicePractitioners)
      .innerJoin(services, eq(servicePractitioners.serviceId, services.id))
      .where(eq(servicePractitioners.practitionerId, practitionerId));
    return results.map(r => ({
      ...r.service_practitioners,
      service: { id: r.services.id, name: r.services.name, price: r.services.price },
    }));
  }

  async addPractitionerToService(data: InsertServicePractitioner): Promise<ServicePractitioner> {
    const [result] = await db.insert(servicePractitioners).values(data).returning();
    return result;
  }

  async removePractitionerFromService(id: string): Promise<void> {
    await db.delete(servicePractitioners).where(eq(servicePractitioners.id, id));
  }

  async updateServicePractitionerFee(id: string, fee: string): Promise<ServicePractitioner> {
    const [result] = await db.update(servicePractitioners).set({ fee }).where(eq(servicePractitioners.id, id)).returning();
    return result;
  }

  // Time Slots
  async getTimeSlot(id: string): Promise<TimeSlot | undefined> {
    const [slot] = await db.select().from(timeSlots).where(eq(timeSlots.id, id));
    return slot || undefined;
  }

  async getTimeSlotsByProvider(providerId: string, date?: string): Promise<TimeSlot[]> {
    const params: any[] = [providerId];
    const dateClause = date ? ` AND date = $2` : "";
    if (date) params.push(date);
    try {
      const result = await pool.query(
        `SELECT id, provider_id, date, start_time, end_time, modality, is_booked, is_blocked
           FROM time_slots
          WHERE provider_id = $1${dateClause}
          ORDER BY date, start_time, end_time`,
        params,
      );
      return result.rows.map((row: any) => ({
        id: row.id,
        providerId: row.provider_id,
        date: row.date,
        startTime: row.start_time,
        endTime: row.end_time,
        modality: row.modality ?? null,
        isBooked: row.is_booked ?? false,
        isBlocked: row.is_blocked ?? false,
      })) as TimeSlot[];
    } catch (err: any) {
      const pgCode = err?.code ?? err?.cause?.code;
      if (pgCode !== "42703") throw err;
      // Keep availability usable during the brief startup-migration window.
      const legacy = await pool.query(
        `SELECT id, provider_id, date, start_time, end_time, is_booked, is_blocked
           FROM time_slots
          WHERE provider_id = $1${dateClause}
          ORDER BY date, start_time, end_time`,
        params,
      );
      return legacy.rows.map((row: any) => ({
        id: row.id,
        providerId: row.provider_id,
        date: row.date,
        startTime: row.start_time,
        endTime: row.end_time,
        modality: null,
        isBooked: row.is_booked ?? false,
        isBlocked: row.is_blocked ?? false,
      })) as TimeSlot[];
    }
  }

  async createTimeSlot(slot: InsertTimeSlot): Promise<TimeSlot> {
    const [newSlot] = await db.insert(timeSlots).values(slot).returning();
    return newSlot;
  }

  async updateTimeSlot(id: string, data: Partial<InsertTimeSlot>): Promise<TimeSlot | undefined> {
    const [updatedSlot] = await db.update(timeSlots).set(data).where(eq(timeSlots.id, id)).returning();
    return updatedSlot || undefined;
  }

  async deleteTimeSlot(id: string): Promise<void> {
    await db.delete(timeSlots).where(eq(timeSlots.id, id));
  }

  // Appointments
  async getAppointment(id: string): Promise<Appointment | undefined> {
    await runServicePackagesAndRequestsMigration().catch(() => {});
    const [appointment] = await db.select().from(appointments).where(eq(appointments.id, id));
    return appointment || undefined;
  }

  async getAppointmentWithDetails(id: string): Promise<AppointmentWithDetails | undefined> {
    await runServicePackagesAndRequestsMigration().catch(() => {});
    const patientUsers = aliasedTable(users, "patientUsers");
    const providerUsers = aliasedTable(users, "providerUsers");
    const result = await db
      .select({
        appointments: appointments,
        patientUser: patientUsers,
        providers: providers,
        providerUser: providerUsers,
        services: services,
        servicePackages: servicePackages,
        practitioners: practitioners,
        payments: payments,
      })
      .from(appointments)
      .innerJoin(patientUsers, eq(appointments.patientId, patientUsers.id))
      .innerJoin(providers, eq(appointments.providerId, providers.id))
      .innerJoin(providerUsers, eq(providers.userId, providerUsers.id))
      .leftJoin(services, eq(appointments.serviceId, services.id))
      .leftJoin(servicePackages, eq(appointments.servicePackageId, servicePackages.id))
      .leftJoin(practitioners, eq(appointments.practitionerId, practitioners.id))
      .leftJoin(payments, eq(payments.appointmentId, appointments.id))
      .where(eq(appointments.id, id));

    if (result.length === 0) return undefined;

    const r = result[0];
    let rootPayment = r.payments ?? null;
    const isInheritedFromParent = !rootPayment && Boolean(r.appointments.parentAppointmentId);
    if (isInheritedFromParent && r.appointments.parentAppointmentId) {
      rootPayment = (await this.getPaymentByAppointment(r.appointments.parentAppointmentId)) ?? null;
    }
    const paymentStatus = resolveSessionPaymentStatus({
      session: r.appointments,
      rootPayment,
    });
    const paymentMethod = rootPayment?.paymentMethod ?? null;
    return {
      ...r.appointments,
      patient: r.patientUser,
      provider: {
        ...r.providers,
        user: r.providerUser,
      },
      service: r.services || undefined,
      servicePackage: r.servicePackages || undefined,
      practitioner: (r.practitioners as any) || undefined,
      payment: rootPayment
        ? {
            ...rootPayment,
            status: paymentStatus,
            seriesPaymentStatus: rootPayment.status ?? "pending",
            paymentMethod,
            isInheritedFromParent,
          } as any
        : undefined,
    };
  }

  private async enrichAppointmentsWithSeriesPayment<T extends { appointments: Appointment; payments: Payment | null }>(
    rows: T[],
  ): Promise<{
    parentPaymentMap: Map<string, Payment>;
    seriesMetaMap: Map<string, { sessionIndex: number; totalSessions: number; rootAppointmentId: string }>;
  }> {
    const parentIds = Array.from(
      new Set(
        rows
          .map((r) => r.appointments.parentAppointmentId)
          .filter((pid): pid is string => Boolean(pid)),
      ),
    );
    const parentPaymentMap = new Map<string, Payment>();
    const seriesMetaMap = new Map<string, { sessionIndex: number; totalSessions: number; rootAppointmentId: string }>();

    if (parentIds.length === 0) {
      return { parentPaymentMap, seriesMetaMap };
    }

    const missingPaymentParentIds = Array.from(
      new Set(
        rows
          .filter((r) => !r.payments && r.appointments.parentAppointmentId)
          .map((r) => r.appointments.parentAppointmentId!)
          .filter(Boolean),
      ),
    );

    const [parentPayments, seriesRows] = await Promise.all([
      missingPaymentParentIds.length > 0
        ? db.select().from(payments).where(inArray(payments.appointmentId, missingPaymentParentIds))
        : Promise.resolve([] as Payment[]),
      db
        .select({
          id: appointments.id,
          parentAppointmentId: appointments.parentAppointmentId,
          date: appointments.date,
          startTime: appointments.startTime,
          createdAt: appointments.createdAt,
        })
        .from(appointments)
        .where(
          or(
            inArray(appointments.id, parentIds),
            inArray(appointments.parentAppointmentId, parentIds),
          ),
        ),
    ]);

    for (const p of parentPayments) {
      if (p.appointmentId) parentPaymentMap.set(p.appointmentId, p);
    }

    const grouped = new Map<string, typeof seriesRows>();
    for (const s of seriesRows) {
      const rootId = s.parentAppointmentId || s.id;
      const list = grouped.get(rootId) ?? [];
      list.push(s);
      grouped.set(rootId, list);
    }
    for (const [rootId, group] of Array.from(grouped.entries())) {
      group.sort((a, b) => {
        if (!a.parentAppointmentId && b.parentAppointmentId) return -1;
        if (a.parentAppointmentId && !b.parentAppointmentId) return 1;
        const cmpDate = String(a.date).localeCompare(String(b.date));
        if (cmpDate !== 0) return cmpDate;
        const cmpTime = String(a.startTime).localeCompare(String(b.startTime));
        if (cmpTime !== 0) return cmpTime;
        return new Date(a.createdAt as any).getTime() - new Date(b.createdAt as any).getTime();
      });
      const totalSessions = group.length;
      group.forEach((item, idx) => {
        seriesMetaMap.set(item.id, {
          sessionIndex: idx + 1,
          totalSessions,
          rootAppointmentId: rootId,
        });
      });
    }

    return { parentPaymentMap, seriesMetaMap };
  }

  async getAppointmentsByPatient(patientId: string): Promise<AppointmentWithDetails[]> {
    await runServicePackagesAndRequestsMigration().catch(() => {});
    const patientUsers = aliasedTable(users, "patientUsers");
    const providerUsers = aliasedTable(users, "providerUsers");
    const result = await db
      .select({
        appointments: appointments,
        users: patientUsers,
        providers: providers,
        users_2: providerUsers,
        services: services,
        servicePackages: servicePackages,
        practitioners: practitioners,
        payments: payments,
      })
      .from(appointments)
      .innerJoin(patientUsers, eq(appointments.patientId, patientUsers.id))
      .innerJoin(providers, eq(appointments.providerId, providers.id))
      .innerJoin(providerUsers, eq(providers.userId, providerUsers.id))
      .leftJoin(services, eq(appointments.serviceId, services.id))
      .leftJoin(servicePackages, eq(appointments.servicePackageId, servicePackages.id))
      .leftJoin(practitioners, eq(appointments.practitionerId, practitioners.id))
      .leftJoin(payments, eq(payments.appointmentId, appointments.id))
      .where(eq(appointments.patientId, patientId))
      .orderBy(desc(appointments.createdAt))
      .limit(500);

    const { parentPaymentMap, seriesMetaMap } = await this.enrichAppointmentsWithSeriesPayment(result);

    return result.map(r => {
      const rootPayment =
        r.payments ??
        (r.appointments.parentAppointmentId
          ? parentPaymentMap.get(r.appointments.parentAppointmentId)
          : undefined);
      const isInheritedFromParent = !r.payments && Boolean(r.appointments.parentAppointmentId && rootPayment);
      const paymentStatus = resolveSessionPaymentStatus({
        session: r.appointments,
        rootPayment,
      });
      const seriesMeta = seriesMetaMap.get(r.appointments.id);
      return {
        ...r.appointments,
        ...(seriesMeta ? seriesMeta : {}),
        patient: r.users,
        provider: {
          ...r.providers,
          user: r.users_2,
        },
        service: r.services || undefined,
        servicePackage: r.servicePackages || undefined,
        practitioner: (r.practitioners as any) || undefined,
        payment: rootPayment
          ? ({
              ...rootPayment,
              status: paymentStatus,
              seriesPaymentStatus: rootPayment.status ?? "pending",
              paymentMethod: rootPayment.paymentMethod ?? null,
              isInheritedFromParent,
            } as any)
          : undefined,
      };
    });
  }

  async getAppointmentsByProvider(providerId: string): Promise<AppointmentWithDetails[]> {
    await runServicePackagesAndRequestsMigration().catch(() => {});
    const patientUsers = aliasedTable(users, "patientUsers");
    const providerUsers = aliasedTable(users, "providerUsers");
    const result = await db
      .select({
        appointments: appointments,
        users: patientUsers,
        providers: providers,
        users_2: providerUsers,
        services: services,
        servicePackages: servicePackages,
        practitioners: practitioners,
        payments: payments,
      })
      .from(appointments)
      .innerJoin(patientUsers, eq(appointments.patientId, patientUsers.id))
      .innerJoin(providers, eq(appointments.providerId, providers.id))
      .innerJoin(providerUsers, eq(providers.userId, providerUsers.id))
      .leftJoin(services, eq(appointments.serviceId, services.id))
      .leftJoin(servicePackages, eq(appointments.servicePackageId, servicePackages.id))
      .leftJoin(practitioners, eq(appointments.practitionerId, practitioners.id))
      .leftJoin(payments, eq(payments.appointmentId, appointments.id))
      .where(eq(appointments.providerId, providerId))
      .orderBy(desc(appointments.createdAt))
      .limit(500);

    const { parentPaymentMap, seriesMetaMap } = await this.enrichAppointmentsWithSeriesPayment(result);

    return result.map(r => {
      const rootPayment =
        r.payments ??
        (r.appointments.parentAppointmentId
          ? parentPaymentMap.get(r.appointments.parentAppointmentId)
          : undefined);
      const isInheritedFromParent = !r.payments && Boolean(r.appointments.parentAppointmentId && rootPayment);
      const paymentStatus = resolveSessionPaymentStatus({
        session: r.appointments,
        rootPayment,
      });
      const paymentMethod = rootPayment?.paymentMethod ?? null;
      const seriesMeta = seriesMetaMap.get(r.appointments.id);
      return {
        ...r.appointments,
        ...(seriesMeta ? seriesMeta : {}),
        patient: r.users,
        provider: {
          ...r.providers,
          user: r.users_2,
        },
        service: r.services || undefined,
        servicePackage: r.servicePackages || undefined,
        practitioner: (r.practitioners as any) || undefined,
        payment: rootPayment
          ? {
              ...rootPayment,
              status: paymentStatus,
              seriesPaymentStatus: rootPayment.status ?? "pending",
              paymentMethod,
              isInheritedFromParent,
            } as any
          : undefined,
      };
    });
  }

  /**
   * Lightweight: returns startTimes (HH:mm) of appointments that block a slot
   * on `date` for `providerId`. Excludes cancelled / rejected. No joins.
   */
  async getProviderBookedStartTimes(providerId: string, date: string): Promise<string[]> {
    const BLOCKING = ["pending", "approved", "confirmed", "in_progress"] as const;
    const rows = await db
      .select({ startTime: appointments.startTime })
      .from(appointments)
      .where(and(
        eq(appointments.providerId, providerId),
        eq(appointments.date, date),
        inArray(appointments.status, [...BLOCKING]),
      ));
    return rows.map(r => r.startTime).filter(Boolean) as string[];
  }

  async getProviderBookedWindows(providerId: string, date: string): Promise<Array<{startTime: string; endTime: string}>> {
    const BLOCKING = ["pending", "approved", "confirmed", "in_progress"] as const;
    const rows = await db
      .select({ startTime: appointments.startTime, endTime: appointments.endTime })
      .from(appointments)
      .where(and(
        eq(appointments.providerId, providerId),
        eq(appointments.date, date),
        inArray(appointments.status, [...BLOCKING]),
      ));
    return rows.filter(r => r.startTime && r.endTime) as Array<{startTime: string; endTime: string}>;
  }

  /**
   * Lightweight: SUM of totalAmount across completed appointments for a provider.
   * Done in SQL (single aggregate row) instead of loading every row + joins.
   */
  async getProviderRevenueTotal(providerId: string): Promise<number> {
    // Safe USD-normalised sum: never fall back to raw HUF/IRR total_amount.
    const { rows } = await pool.query<{ total: string }>(
      `SELECT COALESCE(SUM(
         CASE
           WHEN final_total_usd IS NOT NULL THEN final_total_usd::numeric
           WHEN UPPER(COALESCE(booking_currency, display_currency, CASE WHEN country_code::text IN ('HU','IR') THEN '' ELSE 'USD' END)) = 'USD' THEN COALESCE(total_amount, 0)::numeric
           WHEN exchange_rate_used IS NOT NULL AND exchange_rate_used::numeric > 0 THEN ROUND(COALESCE(total_amount, 0)::numeric / (CASE WHEN UPPER(COALESCE(booking_currency, display_currency, CASE WHEN country_code::text = 'IR' THEN 'IRR' WHEN country_code::text = 'HU' THEN 'HUF' ELSE '' END)) IN ('HUF','IRR','JPY','KRW') AND exchange_rate_used::numeric < 1 THEN 1.0 / exchange_rate_used::numeric ELSE exchange_rate_used::numeric END), 2)
           ELSE 0
         END
       ), 0) AS total
       FROM appointments
       WHERE provider_id = $1 AND payment_status = 'completed'`,
      [providerId],
    );
    return Number(rows[0]?.total ?? 0);
  }

  async createAppointment(appointment: InsertAppointment): Promise<Appointment> {
    // Generate unique appointment number: GL + 6-digit padded sequence
    const raw: any = await db.execute(sql`SELECT nextval('appointment_number_seq')::text AS nextval`);
    const row = Array.isArray(raw) ? raw[0] : raw?.rows?.[0];
    const nextval = row?.nextval;
    const appointmentNumber = 'GL' + String(nextval).padStart(6, '0');
    const [newAppointment] = await db.insert(appointments).values({
      ...appointment,
      appointmentNumber,
    } as any).returning();
    return newAppointment;
  }

  async updateAppointment(id: string, data: Partial<InsertAppointment>): Promise<Appointment | undefined> {
    if ((data as any).status !== undefined) {
      throw new Error("Appointment status changes must use transitionAppointment()");
    }
    const [updatedAppointment] = await db.update(appointments).set(data).where(eq(appointments.id, id)).returning();
    return updatedAppointment || undefined;
  }

  async createAppointmentEvent(event: InsertAppointmentEvent): Promise<AppointmentEvent> {
    const [row] = await db.insert(appointmentEvents).values(event).returning();
    return row;
  }

  async getAppointmentEvents(appointmentId: string): Promise<AppointmentEventWithActor[]> {
    const rows = await db
      .select({
        event: appointmentEvents,
        actor: users,
      })
      .from(appointmentEvents)
      .leftJoin(users, eq(appointmentEvents.actorUserId, users.id))
      .where(eq(appointmentEvents.appointmentId, appointmentId))
      .orderBy(asc(appointmentEvents.createdAt));
    return rows.map(r => ({
      ...r.event,
      actorName: r.actor
        ? `${r.actor.firstName ?? ""} ${r.actor.lastName ?? ""}`.trim() || r.actor.email
        : null,
    }));
  }

  /**
   * Wraps appointment INSERT + first audit event INSERT in a single transaction
   * so the booking is never recorded without its corresponding "book" event.
   * The unique appointmentNumber is generated inside the tx using the same
   * sequence as createAppointment().
   */
  async createAppointmentWithEvent(
    appointment: InsertAppointment,
    event: Omit<InsertAppointmentEvent, "appointmentId">,
  ): Promise<{ appointment: Appointment; event: AppointmentEvent }> {
    return await db.transaction(async (tx) => {
      // Phase 11 — concurrent booking protection.
      // Acquire a transaction-scoped advisory lock keyed on provider+date+startTime
      // so two concurrent bookings for the same slot are serialised at the DB level.
      // This is a second line of defence after the route-level conflict check.
      const lockKey = `${appointment.providerId}|${appointment.date}|${appointment.startTime}`;
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`);

      const raw: any = await tx.execute(sql`SELECT nextval('appointment_number_seq')::text AS nextval`);
      const row = Array.isArray(raw) ? raw[0] : raw?.rows?.[0];
      const appointmentNumber = 'GL' + String(row?.nextval).padStart(6, '0');
      const [created] = await tx.insert(appointments).values({
        ...appointment,
        appointmentNumber,
      } as any).returning();
      const [ev] = await tx.insert(appointmentEvents).values({
        ...event,
        appointmentId: created.id,
      }).returning();
      return { appointment: created, event: ev };
    });
  }

  /**
   * Wraps appointment UPDATE + audit event INSERT in a single transaction so a
   * status change can never be persisted without its audit row (or vice-versa).
   * Returns undefined if the appointment row was not found.
   */
  async updateAppointmentWithEvent(
    id: string,
    data: Partial<InsertAppointment>,
    event: Omit<InsertAppointmentEvent, "appointmentId">,
  ): Promise<{ appointment: Appointment; event: AppointmentEvent } | undefined> {
    if ((data as any).status !== undefined) {
      throw new Error("Appointment status changes must use transitionAppointment()");
    }
    return await db.transaction(async (tx) => {
      const [updated] = await tx
        .update(appointments)
        .set(data)
        .where(eq(appointments.id, id))
        .returning();
      if (!updated) return undefined as any;
      const [ev] = await tx.insert(appointmentEvents).values({
        ...event,
        appointmentId: updated.id,
      }).returning();
      return { appointment: updated, event: ev };
    });
  }

  /**
   * Canonical appointment lifecycle write.
   *
   * The row is locked before checking the transition so two concurrent
   * requests cannot both validate against the same old status. The audit
   * event uses the status read under that lock, not a caller-supplied copy.
   */
  async transitionAppointment(
    id: string,
    data: Partial<InsertAppointment>,
    event: Omit<InsertAppointmentEvent, "appointmentId">,
    options: { allowAdminOverride?: boolean; allowNoop?: boolean } = {},
  ): Promise<AppointmentTransitionResult> {
    const requestedStatus = String((data as any).status ?? "");
    if (!requestedStatus) {
      return { ok: false, status: 400, message: "Appointment status is required for a lifecycle transition." };
    }

    return await db.transaction(async (tx) => {
      const [current] = await tx
        .select()
        .from(appointments)
        .where(eq(appointments.id, id))
        .for("update")
        .limit(1);

      if (!current) {
        return { ok: false, status: 404, message: "Appointment not found." };
      }

      if (current.status === requestedStatus) {
        if (options.allowNoop) {
          // Payment webhooks and retryable wallet flows may repeat a
          // confirmation after the appointment is already confirmed. Apply
          // the non-status snapshot fields, but do not create a duplicate
          // lifecycle event for a no-op.
          const nonStatusData = { ...(data as any) };
          delete nonStatusData.status;
          if (Object.keys(nonStatusData).length === 0) {
            return { ok: true, status: 200, appointment: current };
          }
          const [updatedNoop] = await tx
            .update(appointments)
            .set(nonStatusData)
            .where(eq(appointments.id, id))
            .returning();
          return { ok: true, status: 200, appointment: updatedNoop ?? current };
        }
        return {
          ok: false,
          status: 409,
          message: `Appointment is already ${current.status}.`,
        };
      }

      if (!options.allowAdminOverride && !canTransition(current.status, requestedStatus)) {
        return {
          ok: false,
          status: 409,
          message: `Cannot move appointment from ${current.status} to ${requestedStatus}.`,
          allowed: nextStatusesFor(current.status),
        };
      }

      const [updated] = await tx
        .update(appointments)
        .set(data as any)
        .where(eq(appointments.id, id))
        .returning();
      if (!updated) {
        return { ok: false, status: 404, message: "Appointment not found." };
      }

      const [createdEvent] = await tx
        .insert(appointmentEvents)
        .values({
          ...event,
          appointmentId: updated.id,
          fromStatus: current.status as any,
          toStatus: requestedStatus as any,
        })
        .returning();

      return { ok: true, status: 200, appointment: updated, event: createdEvent };
    });
  }

  async getAllAppointments(opts?: { limit?: number }): Promise<AppointmentWithDetails[]> {
    const patientUsers = aliasedTable(users, "patientUsers");
    const providerUsers = aliasedTable(users, "providerUsers");
    const result = await db
      .select({
        appointments: appointments,
        users: patientUsers,
        providers: providers,
        users_2: providerUsers,
        services: services,
        practitioners: practitioners
      })
      .from(appointments)
      .innerJoin(patientUsers, eq(appointments.patientId, patientUsers.id))
      .innerJoin(providers, eq(appointments.providerId, providers.id))
      .innerJoin(providerUsers, eq(providers.userId, providerUsers.id))
      .leftJoin(services, eq(appointments.serviceId, services.id))
      .leftJoin(practitioners, eq(appointments.practitionerId, practitioners.id))
      .orderBy(desc(appointments.createdAt))
      .limit(Math.min(opts?.limit ?? 500, 500));

    return result.map(r => ({
      ...r.appointments,
      patient: r.users,
      provider: {
        ...r.providers,
        user: r.users_2,
      },
      service: r.services || undefined,
      practitioner: (r.practitioners as any) || undefined,
    }));
  }

  async getAppointmentListPaginated(opts?: {
    page?: number;
    limit?: number;
    countryCode?: string | null;
    userId?: string;
  }): Promise<{ rows: AppointmentWithDetails[]; total: number }> {
    const pageSize = Math.min(opts?.limit ?? 50, 500);
    const offset = ((opts?.page ?? 1) - 1) * pageSize;

    const conditions: SQL[] = [];
    if (opts?.countryCode) {
      conditions.push(eq(appointments.countryCode as any, opts.countryCode));
    }
    if (opts?.userId) {
      conditions.push(
        or(
          eq(appointments.patientId, opts.userId),
        )!,
      );
    }

    const where = conditions.length > 0 ? and(...conditions) : undefined;
    const [{ total }] = await db
      .select({ total: count() })
      .from(appointments)
      .where(where);

    const patientUsers = aliasedTable(users, "patientUsers");
    const providerUsers = aliasedTable(users, "providerUsers");
    const result = await db
      .select({
        appointments: appointments,
        users: patientUsers,
        providers: providers,
        users_2: providerUsers,
        services: services,
        practitioners: practitioners,
      })
      .from(appointments)
      .innerJoin(patientUsers, eq(appointments.patientId, patientUsers.id))
      .innerJoin(providers, eq(appointments.providerId, providers.id))
      .innerJoin(providerUsers, eq(providers.userId, providerUsers.id))
      .leftJoin(services, eq(appointments.serviceId, services.id))
      .leftJoin(practitioners, eq(appointments.practitionerId, practitioners.id))
      .where(where)
      .orderBy(desc(appointments.createdAt))
      .limit(pageSize)
      .offset(offset);

    const rows = result.map(r => ({
      ...r.appointments,
      patient: r.users,
      provider: {
        ...r.providers,
        user: r.users_2,
      },
      service: r.services || undefined,
      practitioner: (r.practitioners as any) || undefined,
    }));

    return { rows, total: Number(total) };
  }

  // Reviews
  async getReview(id: string): Promise<Review | undefined> {
    const [review] = await db.select().from(reviews).where(eq(reviews.id, id));
    return review || undefined;
  }

  async getReviewsByProvider(providerId: string, includePending = false): Promise<ReviewWithPatient[]> {
    const result = await db
      .select()
      .from(reviews)
      .innerJoin(users, eq(reviews.patientId, users.id))
      .where(includePending
        ? eq(reviews.providerId, providerId)
        : and(eq(reviews.providerId, providerId), eq(reviews.status, "approved")))
      .orderBy(desc(reviews.createdAt));

    return result.map(r => ({
      ...r.reviews,
      patient: r.users,
    }));
  }

  async createReview(review: InsertReview): Promise<Review> {
    const [newReview] = await db.insert(reviews).values(review).returning();
    // Keep provider.rating + provider.totalReviews in sync so search/sort by rating stays accurate
    try {
      await this.recomputeProviderRating(review.providerId);
    } catch (err) {
      console.error("recomputeProviderRating after createReview failed:", err);
    }
    return newReview;
  }

  async recomputeProviderRating(providerId: string): Promise<{ rating: string; totalReviews: number }> {
    const raw: any = await db.execute(
      sql`SELECT AVG(rating)::numeric(2,1) AS avg_rating, COUNT(*)::int AS total
          FROM reviews WHERE provider_id = ${providerId} AND status = 'approved'`
    );
    const row = Array.isArray(raw) ? raw[0] : raw?.rows?.[0];
    const avg = row?.avg_rating != null ? String(row.avg_rating) : "0";
    const total = row?.total != null ? Number(row.total) : 0;
    await db.update(providers)
      .set({ rating: avg, totalReviews: total })
      .where(eq(providers.id, providerId));
    return { rating: avg, totalReviews: total };
  }

  async getReviewByAppointment(appointmentId: string): Promise<Review | undefined> {
    const [review] = await db.select().from(reviews).where(eq(reviews.appointmentId, appointmentId));
    return review || undefined;
  }

  async replyToReview(reviewId: string, reply: string): Promise<Review | undefined> {
    const [updated] = await db.update(reviews)
      .set({ providerReply: reply, providerReplyAt: new Date() })
      .where(eq(reviews.id, reviewId))
      .returning();
    return updated || undefined;
  }

  async duplicateService(id: string): Promise<Service | undefined> {
    const [src] = await db.select().from(services).where(eq(services.id, id));
    if (!src) return undefined;
    const { id: _id, createdAt: _ca, ...rest } = src as any;
    const [copy] = await db.insert(services).values({
      ...rest,
      name: `${src.name} (copy)`,
    }).returning();
    return copy;
  }

  async reorderServices(updates: { id: string; sortOrder: number }[]): Promise<void> {
    for (const u of updates) {
      await db.update(services).set({ sortOrder: u.sortOrder }).where(eq(services.id, u.id));
    }
  }

  async bulkCreateTimeSlots(slots: InsertTimeSlot[]): Promise<TimeSlot[]> {
    if (slots.length === 0) return [];
    return db
      .insert(timeSlots)
      .values(slots)
      // Modality-aware uniqueness is an expression index
      // (COALESCE(modality, '__shared__')), so a column-targeted conflict
      // clause would no longer match the database index.
      .onConflictDoNothing()
      .returning();
  }

  async deleteTimeSlotsByProviderAndDate(providerId: string, date: string): Promise<void> {
    await db.delete(timeSlots).where(and(eq(timeSlots.providerId, providerId), eq(timeSlots.date, date)));
  }

  /**
   * Safe range deletion — purges ONLY unbooked and un-held slots.
   * Booked slots (is_booked = true) and slots with an active hold in
   * appointment_slot_holds are left untouched.
   * Returns { deletedCount, preservedCount }.
   */
  async deleteSlotsByRange(
    providerId: string,
    startDate: string,
    endDate: string,
  ): Promise<{ deletedCount: number; preservedCount: number }> {
    const client = await pool.connect();
    try {
      // Count total slots in range first
      const totalRes = await client.query<{ cnt: string }>(
        `SELECT COUNT(*) AS cnt FROM time_slots
          WHERE provider_id = $1
            AND date::date >= $2::date
            AND date::date <= $3::date`,
        [providerId, startDate, endDate],
      );
      const total = Number(totalRes.rows[0]?.cnt ?? 0);

      // Delete only slots that are NOT booked and NOT actively held.
      // appointment_slot_holds tracks holds by date+start_time+end_time (no time_slot_id FK).
      const delRes = await client.query<{ cnt: string }>(
        `WITH deleted AS (
           DELETE FROM time_slots
           WHERE  provider_id = $1
             AND  date::date >= $2::date
             AND  date::date <= $3::date
             AND  is_booked = false
             AND  NOT EXISTS (
               SELECT 1 FROM appointment_slot_holds ash
               WHERE  ash.provider_id = time_slots.provider_id
                 AND  ash.date        = time_slots.date
                 AND  ash.start_time  = time_slots.start_time
                 AND  ash.end_time    = time_slots.end_time
                 AND  ash.expires_at  > NOW()
             )
           RETURNING id
         )
         SELECT COUNT(*) AS cnt FROM deleted`,
        [providerId, startDate, endDate],
      );
      const deletedCount = Number(delRes.rows[0]?.cnt ?? 0);
      const preservedCount = total - deletedCount;
      return { deletedCount, preservedCount };
    } finally {
      client.release();
    }
  }

  async getUnreadNotificationCount(userId: string): Promise<number> {
    const [row] = await db.select({ c: count() }).from(userNotifications)
      .where(and(eq(userNotifications.userId, userId), eq(userNotifications.isRead, false)));
    return Number(row?.c ?? 0);
  }

  async markAllNotificationsRead(userId: string): Promise<void> {
    await db.update(userNotifications).set({ isRead: true }).where(eq(userNotifications.userId, userId));
  }

  // Payments
  async getPayment(id: string): Promise<Payment | undefined> {
    const [payment] = await db.select().from(payments).where(eq(payments.id, id));
    return payment || undefined;
  }

  async getPaymentByAppointment(appointmentId: string): Promise<Payment | undefined> {
    const [payment] = await db.select().from(payments).where(eq(payments.appointmentId, appointmentId));
    return payment || undefined;
  }

  async createPayment(payment: InsertPayment): Promise<Payment> {
    const [newPayment] = await db.insert(payments).values(payment).returning();
    return newPayment;
  }

  async updatePayment(id: string, data: Partial<InsertPayment>): Promise<Payment | undefined> {
    const [updatedPayment] = await db.update(payments).set(data).where(eq(payments.id, id)).returning();
    return updatedPayment || undefined;
  }

  async getAllPayments(opts?: { limit?: number }): Promise<Payment[]> {
    return db.select().from(payments).orderBy(desc(payments.createdAt)).limit(Math.min(opts?.limit ?? 500, 500));
  }

  // Refresh Tokens
  async getRefreshTokenByHash(hash: string): Promise<RefreshToken | undefined> {
    const [t] = await db.select().from(refreshTokens).where(eq(refreshTokens.tokenHash, hash));
    return t || undefined;
  }

  async createRefreshToken(refreshToken: InsertRefreshToken): Promise<RefreshToken> {
    const [t] = await db.insert(refreshTokens).values(refreshToken).returning();
    return t;
  }

  async deleteRefreshTokenByHash(hash: string): Promise<void> {
    await db.delete(refreshTokens).where(eq(refreshTokens.tokenHash, hash));
  }

  async deleteRefreshTokensByUser(userId: string): Promise<void> {
    await db.delete(refreshTokens).where(eq(refreshTokens.userId, userId));
  }

  // Promo Codes
  async createPromoCode(data: InsertPromoCode): Promise<PromoCode> {
    const [c] = await db.insert(promoCodes).values(data).returning();
    return c;
  }

  async getAllPromoCodes(): Promise<PromoCode[]> {
    return db.select().from(promoCodes).orderBy(desc(promoCodes.createdAt));
  }

  async getPromoCodeByCode(code: string): Promise<PromoCode | undefined> {
    const [c] = await db.select().from(promoCodes).where(eq(promoCodes.code, code));
    return c || undefined;
  }

  async updatePromoCode(id: string, data: Partial<PromoCode>): Promise<PromoCode | undefined> {
    const [c] = await db.update(promoCodes).set(data).where(eq(promoCodes.id, id)).returning();
    return c || undefined;
  }

  async deletePromoCode(id: string): Promise<void> {
    await db.delete(promoCodes).where(eq(promoCodes.id, id));
  }

  // Provider Pricing Overrides
  async createProviderPricingOverride(data: InsertProviderPricingOverride): Promise<ProviderPricingOverride> {
    const [o] = await db.insert(providerPricingOverrides).values(data).returning();
    return o;
  }

  async getProviderPricingOverride(providerId: string): Promise<ProviderPricingOverride | undefined> {
    const [o] = await db.select().from(providerPricingOverrides).where(eq(providerPricingOverrides.providerId, providerId));
    return o || undefined;
  }

  async getAllPricingOverrides(): Promise<ProviderPricingOverride[]> {
    return db.select().from(providerPricingOverrides).orderBy(desc(providerPricingOverrides.createdAt));
  }

  async updateProviderPricingOverride(id: string, data: Partial<ProviderPricingOverride>): Promise<ProviderPricingOverride | undefined> {
    const [o] = await db.update(providerPricingOverrides).set(data).where(eq(providerPricingOverrides.id, id)).returning();
    return o || undefined;
  }

  async deleteProviderPricingOverride(id: string): Promise<void> {
    await db.delete(providerPricingOverrides).where(eq(providerPricingOverrides.id, id));
  }

  // Audit Logs
  async createAuditLog(data: InsertAuditLog): Promise<AuditLog> {
    const [l] = await db.insert(auditLogs).values(data).returning();
    return l;
  }

  async getAllAuditLogs(opts?: { limit?: number; offset?: number; action?: string; entityType?: string; countryCode?: string }): Promise<{ logs: AuditLog[]; total: number }> {
    const limit = Math.min(opts?.limit ?? 50, 200);
    const offset = opts?.offset ?? 0;
    const conditions: any[] = [];
    if (opts?.action) conditions.push(eq(auditLogs.action, opts.action as any));
    if (opts?.entityType) conditions.push(eq(auditLogs.entityType, opts.entityType));
    if (opts?.countryCode) conditions.push(eq(auditLogs.countryCode, opts.countryCode));
    const where = conditions.length > 0 ? and(...conditions) : undefined;
    const [totalRow] = await db.select({ count: count() }).from(auditLogs).where(where);
    const logs = await db.select().from(auditLogs).where(where).orderBy(desc(auditLogs.createdAt)).limit(limit).offset(offset);
    return { logs, total: Number(totalRow?.count ?? 0) };
  }

  async createSystemEvent(data: InsertSystemEvent): Promise<SystemEvent> {
    const [ev] = await db.insert(systemEvents).values(data).returning();
    return ev;
  }

  async getSystemEvents(opts?: { limit?: number; offset?: number; eventType?: string; severity?: string; countryCode?: string; unresolvedOnly?: boolean }): Promise<{ events: SystemEvent[]; total: number }> {
    const limit = Math.min(opts?.limit ?? 50, 200);
    const offset = opts?.offset ?? 0;
    const conditions: any[] = [];
    if (opts?.eventType) conditions.push(eq(systemEvents.eventType, opts.eventType as any));
    if (opts?.severity) conditions.push(eq(systemEvents.severity, opts.severity as any));
    if (opts?.countryCode) conditions.push(eq(systemEvents.countryCode, opts.countryCode));
    if (opts?.unresolvedOnly) conditions.push(isNull(systemEvents.resolvedAt));
    const where = conditions.length > 0 ? and(...conditions) : undefined;
    const [totalRow] = await db.select({ count: count() }).from(systemEvents).where(where);
    const events = await db.select().from(systemEvents).where(where).orderBy(desc(systemEvents.createdAt)).limit(limit).offset(offset);
    return { events, total: Number(totalRow?.count ?? 0) };
  }

  async resolveSystemEvent(id: string, resolvedBy: string): Promise<SystemEvent | undefined> {
    const [ev] = await db.update(systemEvents)
      .set({ resolvedAt: new Date(), resolvedBy })
      .where(eq(systemEvents.id, id))
      .returning();
    return ev;
  }

  async getSystemEventStats(countryCode?: string): Promise<{
    totalUnresolved: number;
    bySeverity: Record<string, number>;
    byType: Record<string, number>;
    recentErrors: SystemEvent[];
  }> {
    const conditions: any[] = [isNull(systemEvents.resolvedAt)];
    if (countryCode) conditions.push(eq(systemEvents.countryCode, countryCode));
    const where = and(...conditions);
    const [totalRow] = await db.select({ count: count() }).from(systemEvents).where(where);
    const allUnresolved = await db.select().from(systemEvents).where(where).orderBy(desc(systemEvents.createdAt)).limit(200);
    const bySeverity: Record<string, number> = {};
    const byType: Record<string, number> = {};
    allUnresolved.forEach((e) => {
      bySeverity[e.severity] = (bySeverity[e.severity] ?? 0) + 1;
      byType[e.eventType] = (byType[e.eventType] ?? 0) + 1;
    });
    const recentErrors = allUnresolved.filter((e) => e.severity === "error" || e.severity === "critical").slice(0, 10);
    return { totalUnresolved: Number(totalRow?.count ?? 0), bySeverity, byType, recentErrors };
  }

  async getEnhancedAnalytics(countryCode?: string): Promise<{
    newUsersLast30Days: number;
    newProvidersLast30Days: number;
    activePatients: number;
    returningPatients: number;
    retentionRate: number;
    avgAppointmentsPerPatient: number;
    refundCount: number;
    refundTotal: string;
    topProviders: Array<{ providerId: string; providerName: string; appointmentCount: number; revenue: string }>;
    bookingsByType: Array<{ visitType: string; count: number }>;
    cancelRate: number;
    providerApprovalsPending: number;
    verificationPending: number;
    growthSeries: Array<{ name: string; users: number; providers: number; bookings: number }>;
  }> {
    // Sprint 4: All queries run in parallel (Promise.all) and the 6-month
    // growth series loop (18 round-trips) is replaced with a single CTE.
    // Country filter uses parameterized $N — no string interpolation.
    //
    // IMPORTANT: All 11 queries run on a single checked-out pool client to
    // prevent pool exhaustion (pool_size=15). Using pool.query() directly
    // in Promise.all could grab up to 11 connections simultaneously.
    const cc = countryCode ?? null;
    const thirty = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const ninety = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);

    const { pool } = await import("../db");
    const client = await pool.connect();

    let newUsersRes, newProvsRes, activePatientsRes, returningRes, refundRes,
        topProvRes, typeRes, cancelRes, pendingProvsRes, verifyPendingRes, growthRes;
    try {
      // Run all 11 queries sequentially on a single client (avoids pool exhaustion
      // and the pg@9 deprecation warning about concurrent queries on one client).
      newUsersRes = await client.query(
        `SELECT COUNT(*) FROM users
         WHERE role='patient' AND created_at >= $1 AND ($2::text IS NULL OR country_code::text = $2)`,
        [thirty, cc],
      );
      newProvsRes = await client.query(
        `SELECT COUNT(*) FROM providers
         WHERE created_at >= $1 AND ($2::text IS NULL OR country_code::text = $2)`,
        [thirty, cc],
      );
      activePatientsRes = await client.query(
        `SELECT COUNT(DISTINCT patient_id) FROM appointments
         WHERE created_at >= $1 AND ($2::text IS NULL OR country_code::text = $2)`,
        [ninety, cc],
      );
      returningRes = await client.query(
        `SELECT COUNT(*) FROM (
           SELECT patient_id FROM appointments
           WHERE ($1::text IS NULL OR country_code::text = $1)
           GROUP BY patient_id HAVING COUNT(*) > 1
         ) sub`,
        [cc],
      );
      refundRes = await client.query(
        `SELECT COUNT(*) AS cnt, COALESCE(SUM(amount), 0) AS total
         FROM payments
         WHERE status = 'refunded' AND ($1::text IS NULL OR country_code::text = $1)`,
        [cc],
      );
      topProvRes = await client.query(
        `SELECT a.provider_id,
                COALESCE(u.first_name || ' ' || u.last_name, p.clinic_name, 'Provider') AS name,
                COUNT(a.id) AS apt_count,
                COALESCE(SUM(CASE WHEN pay.status = 'completed' THEN pay.amount::numeric ELSE 0 END), 0) AS rev
         FROM appointments a
         JOIN providers p ON p.id = a.provider_id
         LEFT JOIN users u ON u.id = p.user_id
         LEFT JOIN payments pay ON pay.appointment_id = a.id
         WHERE a.status = 'completed' AND ($1::text IS NULL OR a.country_code::text = $1)
         GROUP BY a.provider_id, name
         ORDER BY apt_count DESC LIMIT 5`,
        [cc],
      );
      typeRes = await client.query(
        `SELECT visit_type, COUNT(*) AS cnt FROM appointments
         WHERE ($1::text IS NULL OR country_code::text = $1) GROUP BY visit_type`,
        [cc],
      );
      cancelRes = await client.query(
        `SELECT COUNT(*) AS total,
                SUM(CASE WHEN status IN ('cancelled','cancelled_by_patient','cancelled_by_provider') THEN 1 ELSE 0 END) AS cancelled
         FROM appointments WHERE ($1::text IS NULL OR country_code::text = $1)`,
        [cc],
      );
      pendingProvsRes = await client.query(
        `SELECT COUNT(*) FROM providers
         WHERE status = 'pending' AND ($1::text IS NULL OR country_code::text = $1)`,
        [cc],
      );
      verifyPendingRes = await client.query(
        `SELECT COUNT(*) FROM provider_documents pd
         JOIN providers p ON p.id = pd.provider_id
         WHERE pd.verification_status = 'pending' AND ($1::text IS NULL OR p.country_code::text = $1)`,
        [cc],
      );
      growthRes = await client.query(
        `WITH months AS (
           SELECT generate_series AS month_start
           FROM generate_series(
             date_trunc('month', now() - interval '5 months'),
             date_trunc('month', now()),
             interval '1 month'
           )
         ),
         u_agg AS (
           SELECT date_trunc('month', created_at) AS m, COUNT(*) AS cnt
           FROM users
           WHERE role = 'patient' AND ($1::text IS NULL OR country_code::text = $1)
           GROUP BY 1
         ),
         p_agg AS (
           SELECT date_trunc('month', created_at) AS m, COUNT(*) AS cnt
           FROM providers
           WHERE ($1::text IS NULL OR country_code::text = $1)
           GROUP BY 1
         ),
         a_agg AS (
           SELECT date_trunc('month', created_at) AS m, COUNT(*) AS cnt
           FROM appointments
           WHERE ($1::text IS NULL OR country_code::text = $1)
           GROUP BY 1
         )
         SELECT
           to_char(months.month_start, 'Mon ''YY') AS name,
           COALESCE(u.cnt, 0)::int AS users,
           COALESCE(p.cnt, 0)::int AS providers,
           COALESCE(a.cnt, 0)::int AS bookings
         FROM months
         LEFT JOIN u_agg u ON u.m = months.month_start
         LEFT JOIN p_agg p ON p.m = months.month_start
         LEFT JOIN a_agg a ON a.m = months.month_start
         ORDER BY months.month_start`,
        [cc],
      );
    } finally {
      client.release();
    }

    const [newUsersRow] = newUsersRes.rows;
    const [newProvsRow] = newProvsRes.rows;
    const [activePatientsRow] = activePatientsRes.rows;
    const [returningRow] = returningRes.rows;
    const [refundRow] = refundRes.rows;
    const topProvRows = topProvRes.rows;
    const typeRows = typeRes.rows;
    const [cancelRow] = cancelRes.rows;
    const [pendingProvsRow] = pendingProvsRes.rows;
    const [verifyPendingRow] = verifyPendingRes.rows;
    const growthRows = growthRes.rows;

    const activePatientsNum = Number(activePatientsRow?.count ?? 0);
    const returningNum = Number(returningRow?.count ?? 0);
    const totalAppts = Number(cancelRow?.total ?? 1);
    const cancelledAppts = Number(cancelRow?.cancelled ?? 0);

    return {
      newUsersLast30Days: Number(newUsersRow?.count ?? 0),
      newProvidersLast30Days: Number(newProvsRow?.count ?? 0),
      activePatients: activePatientsNum,
      returningPatients: returningNum,
      retentionRate: activePatientsNum > 0 ? Math.round((returningNum / activePatientsNum) * 100) : 0,
      avgAppointmentsPerPatient: activePatientsNum > 0 ? Math.round((totalAppts / activePatientsNum) * 10) / 10 : 0,
      refundCount: Number(refundRow?.cnt ?? 0),
      refundTotal: round2(Number(refundRow?.total ?? 0)).toFixed(2),
      topProviders: topProvRows.map((r: any) => ({
        providerId: r.provider_id,
        providerName: r.name,
        appointmentCount: Number(r.apt_count),
        revenue: round2(Number(r.rev)).toFixed(2),
      })),
      bookingsByType: typeRows.map((r: any) => ({ visitType: r.visit_type, count: Number(r.cnt) })),
      cancelRate: totalAppts > 0 ? Math.round((cancelledAppts / totalAppts) * 1000) / 10 : 0,
      providerApprovalsPending: Number(pendingProvsRow?.count ?? 0),
      verificationPending: Number(verifyPendingRow?.count ?? 0),
      growthSeries: growthRows.map((r: any) => ({
        name: r.name,
        users: Number(r.users),
        providers: Number(r.providers),
        bookings: Number(r.bookings),
      })),
    };
  }

  async getAuditLogsByUser(userId: string, opts?: { limit?: number; offset?: number }): Promise<AuditLog[]> {
    return db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.userId, userId))
      .orderBy(desc(auditLogs.createdAt))
      .limit(Math.min(opts?.limit ?? 200, 500))
      .offset(opts?.offset ?? 0);
  }

  async getCountryMigrationHistory() {
    // One row per global-admin country migration. We left-join users twice:
    // once to fetch the latest contact info for the migrated user (their email
    // in details may be stale if they later changed it), once for the operator
    // who performed the migration.
    const rows = await db.execute(sql`
      SELECT
        al.id              AS id,
        al.created_at      AS created_at,
        al.entity_id       AS target_user_id,
        al.details         AS details,
        tu.email           AS target_email_now,
        tu.first_name      AS target_first,
        tu.last_name       AS target_last,
        al.user_id         AS performer_id,
        pu.email           AS performer_email,
        pu.first_name      AS performer_first,
        pu.last_name       AS performer_last
      FROM audit_logs al
      LEFT JOIN users tu ON tu.id = al.entity_id
      LEFT JOIN users pu ON pu.id = al.user_id
      WHERE al.entity_type = 'user_country_migration'
      ORDER BY al.created_at DESC
    `);
    const data = ((rows as any).rows ?? rows) as any[];
    return data.map((r) => {
      let parsed: any = {};
      if (typeof r.details === "string") {
        try { parsed = JSON.parse(r.details); } catch { parsed = {}; }
      } else if (r.details && typeof r.details === "object") {
        parsed = r.details;
      }
      const targetEmail = r.target_email_now || parsed.targetUserEmail || null;
      const targetName = [r.target_first, r.target_last].filter(Boolean).join(" ").trim() || null;
      const performerName = [r.performer_first, r.performer_last].filter(Boolean).join(" ").trim() || null;
      return {
        id: r.id as string,
        createdAt: r.created_at ? new Date(r.created_at) : null,
        targetUserId: (r.target_user_id ?? parsed.targetUserId ?? null) as string | null,
        targetUserEmail: targetEmail,
        targetUserName: targetName,
        fromCountry: (parsed.fromCountry ?? null) as string | null,
        toCountry: (parsed.toCountry ?? null) as string | null,
        counts: (parsed.counts ?? null) as Record<string, number> | null,
        reason: (parsed.reason ?? null) as string | null,
        performedById: (r.performer_id ?? null) as string | null,
        performedByEmail: (r.performer_email ?? null) as string | null,
        performedByName: performerName,
      };
    });
  }

  // Tenancy migration: atomically rewrite country_code on the user and every
  // tenancy-bound row that depends on them. Implemented as a single
  // transaction so a partial failure leaves nothing orphaned. We touch only
  // the tables that actually have a country_code column today.
  async migrateUserCountry(userId: string, targetCountry: string): Promise<{
    userId: string;
    fromCountry: string;
    toCountry: string;
    counts: Record<string, number>;
  }> {
    const counts: Record<string, number> = {};
    let fromCountry = "";
    await db.transaction(async (tx) => {
      const userRow = await tx.execute(sql`SELECT country_code FROM users WHERE id = ${userId} FOR UPDATE`);
      const rows = (userRow as any).rows ?? userRow;
      if (!rows || rows.length === 0) {
        throw new Error("User not found");
      }
      fromCountry = rows[0].country_code as string;
      if (fromCountry === targetCountry) {
        throw new Error("User is already in target country");
      }

      const providerRows = await tx.execute(sql`SELECT id FROM providers WHERE user_id = ${userId}`);
      const providerIds: string[] = ((providerRows as any).rows ?? providerRows).map((r: any) => r.id);
      const provIn = providerIds.length
        ? sql`(${sql.join(providerIds.map((v) => sql`${v}`), sql.raw(','))})`
        : null;

      const u = await tx.execute(sql`UPDATE users SET country_code = ${targetCountry}::country_code WHERE id = ${userId}`);
      counts.users = (u as any).rowCount ?? 0;

      if (provIn) {
        const p = await tx.execute(sql`UPDATE providers SET country_code = ${targetCountry}::country_code WHERE id IN ${provIn}`);
        counts.providers = (p as any).rowCount ?? 0;
        const s = await tx.execute(sql`UPDATE services SET country_code = ${targetCountry}::country_code WHERE provider_id IN ${provIn}`);
        counts.services = (s as any).rowCount ?? 0;
        const sr = await tx.execute(sql`UPDATE service_requests SET country_code = ${targetCountry}::country_code WHERE provider_id IN ${provIn}`);
        counts.service_requests = (sr as any).rowCount ?? 0;
      } else {
        counts.providers = 0;
        counts.services = 0;
        counts.service_requests = 0;
      }

      // Appointments: as patient OR as provider.
      const apptWhereClauses: any[] = [sql`patient_id = ${userId}`];
      if (provIn) apptWhereClauses.push(sql`provider_id IN ${provIn}`);
      const apptWhere = sql.join(apptWhereClauses, sql.raw(' OR '));
      const a = await tx.execute(sql`UPDATE appointments SET country_code = ${targetCountry}::country_code WHERE ${apptWhere}`);
      counts.appointments = (a as any).rowCount ?? 0;

      // Invoices & payments: by patient (covers everything they owe/have paid).
      const inv = await tx.execute(sql`UPDATE invoices SET country_code = ${targetCountry}::country_code WHERE patient_id = ${userId}`);
      counts.invoices = (inv as any).rowCount ?? 0;
      const pay = await tx.execute(sql`UPDATE payments SET country_code = ${targetCountry}::country_code WHERE patient_id = ${userId}`);
      counts.payments = (pay as any).rowCount ?? 0;

      // Group session participations the user owns (the sessions themselves
      // are tenanted by the provider, so we don't touch group_sessions here).
      const gsp = await tx.execute(sql`UPDATE group_session_participants SET country_code = ${targetCountry}::country_code WHERE user_id = ${userId}`);
      counts.groupSessionParticipants = (gsp as any).rowCount ?? 0;
    });

    return { userId, fromCountry, toCountry: targetCountry, counts };
  }

  // group sessions methods — see storage/group-sessions.mixin.ts
  // ─────────────────────────────────────────────────────────────────────────
  // Provider earnings & payouts
  // Idempotent: relies on unique(appointment_id) so duplicate calls are no-ops.
  // ─────────────────────────────────────────────────────────────────────────
  async recordProviderEarning(appointmentId: string): Promise<ProviderEarning | null> {
    const _rates = await getRates();
    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      // The unique appointment_id constraint is the idempotency key. A
      // concurrent caller that loses the insert race returns the existing row
      // without crediting the wallet a second time.
      const existing = await client.query(`SELECT * FROM provider_earnings WHERE appointment_id = $1 FOR UPDATE`, [appointmentId]);

      const appointmentResult = await client.query(`
        SELECT
          a.*,
           pay.payment_method AS settlement_payment_method,
           pay.status AS settlement_payment_status,
           pay.paid_amount_usd AS settlement_paid_amount_usd,
           pay.refunded_amount AS settlement_refunded_amount_usd,
          p.fee_split_ratio
        FROM appointments a
        JOIN providers p ON p.id = a.provider_id
          LEFT JOIN LATERAL (
          SELECT payment_method, status, paid_amount_usd, refunded_amount
          FROM payments
            WHERE appointment_id = a.id
          ORDER BY created_at DESC
          LIMIT 1
        ) pay ON true
        WHERE a.id = $1
        FOR UPDATE OF a
      `, [appointmentId]);
      const appt = appointmentResult.rows[0];
      if (!appt) {
        await client.query("ROLLBACK");
        return null;
      }
      // Offline methods are eligible only after the provider/admin explicitly
      // records receipt. The completed payment row and the appointment
      // snapshot must agree; this prevents a status-only completion path from
      // creating provider earnings or wallet credit for unpaid cash.
      if (
         appt.status !== "completed" ||
         !["paid", "partially_refunded", "refunded", "disputed"].includes(
           String(appt.settlement_payment_status || "").toLowerCase(),
         ) ||
         !["card", "wallet", "cash", "bank_transfer", "mixed"].includes(
          String(appt.settlement_payment_method || "").toLowerCase(),
        )
      ) {
        await client.query("ROLLBACK");
        return null;
      }
      const settlementPaymentStatus = String(appt.settlement_payment_status || "").toLowerCase();
      const settlementRemainingUsd = Math.max(
        0,
        Number(appt.settlement_paid_amount_usd || 0) -
        Number(appt.settlement_refunded_amount_usd || 0),
      );
      // A fully refunded booking must never create a new earning record on a
      // completion retry. Partial refunds remain eligible only for the
      // unrefunded portion.
      if (
        settlementPaymentStatus === "refunded" ||
        (settlementPaymentStatus === "partially_refunded" && settlementRemainingUsd <= 0.005)
      ) {
        await client.query("ROLLBACK");
        return null;
      }

      const totalAmountLocal = Number(appt.total_amount || 0);
      // Tax ownership is part of the immutable appointment snapshot.
      // Never use tax_amount here: it includes platform tax.
      const serviceTaxAmountLocal = Number(appt.service_tax_amount || 0);
      const providerGrossEarningsLocal = Number(appt.provider_gross_earnings_snapshot ?? 0);
      const countryCode = appt.country_code || "HU";
      const currency = countryCurrency(countryCode as CountryCode);
      const pb = appt.pricing_breakdown as any;
      let providerNetEarningsLocal = Number(pb?.providerEarnings ?? 0);
      const snapshot = await client.query(`
        SELECT
          COALESCE(provider_net_earnings_snapshot::numeric, 0) AS provider_earnings,
          COALESCE(service_subtotal::numeric, 0) AS service_subtotal,
          COALESCE(service_tax_amount::numeric, 0) AS service_tax_amount,
          COALESCE(commission_amount::numeric, 0) AS commission_amount
        FROM appointments WHERE id = $1
      `, [appointmentId]);
      if (Number(snapshot.rows[0]?.provider_earnings ?? 0) > 0) {
        providerNetEarningsLocal = Number(snapshot.rows[0].provider_earnings);
      }
      // If the canonical provider snapshot is unavailable, use the remaining
      // immutable booking economics rather than current configuration.
      if (!(providerNetEarningsLocal > 0) && Number(snapshot.rows[0]?.service_subtotal ?? 0) > 0) {
        providerNetEarningsLocal = Math.max(
          0,
          Number(snapshot.rows[0].service_subtotal) +
          Number(snapshot.rows[0].service_tax_amount ?? serviceTaxAmountLocal) -
          Number(snapshot.rows[0].commission_amount ?? 0),
        );
      }
      const resolvedProviderGrossEarningsLocal = providerGrossEarningsLocal > 0
        ? providerGrossEarningsLocal
        : Math.max(0, providerNetEarningsLocal + Number(appt.commission_amount ?? 0));
      const paymentMethod = String(appt.settlement_payment_method || "").toLowerCase();
      const paidAmountUsd = Math.max(0, Number(appt.settlement_paid_amount_usd || 0));
      const refundedAmountUsd = Math.max(0, Number(appt.settlement_refunded_amount_usd || 0));
      const offlineUnrefundedRatio = OFFLINE_PAYMENT_METHODS.has(paymentMethod) && paidAmountUsd > 0
        ? Math.min(1, Math.max(0, (paidAmountUsd - refundedAmountUsd) / paidAmountUsd))
        : 1;
      const effectiveProviderNetEarningsLocal = providerNetEarningsLocal * offlineUnrefundedRatio;
      const effectiveServiceTaxAmountLocal = serviceTaxAmountLocal * offlineUnrefundedRatio;
      const effectiveProviderGrossEarningsLocal = resolvedProviderGrossEarningsLocal * offlineUnrefundedRatio;
      const platformFeeLocal = Math.max(0, Number(appt.platform_fee_amount || 0)) * offlineUnrefundedRatio;
      const platformTaxLocal = Math.max(0, Number(appt.platform_tax_amount || 0)) * offlineUnrefundedRatio;
      const commissionLocal = Math.max(
        0,
        Number(appt.commission_amount ?? snapshot.rows[0]?.commission_amount ?? 0),
      ) * offlineUnrefundedRatio;

      const settlement = calculateProviderSettlement({
        providerNetEarningsLocal: effectiveProviderNetEarningsLocal,
        serviceTaxLocal: effectiveServiceTaxAmountLocal,
        platformFeeLocal,
        platformTaxLocal,
        commissionLocal,
        paymentMethod: appt.settlement_payment_method,
        bookingCurrency: currency,
        rates: _rates,
      });
      const rateVal = settlement.exchangeRateUsed;
      const exchangeRate = Number((1 / rateVal).toFixed(12));
      const totalAmountUsd = Number(appt.final_total_usd || 0) > 0
        ? round2(Number(appt.final_total_usd))
        : round2(totalAmountLocal / rateVal);
      const platformFeeUsd = round2(platformFeeLocal / rateVal);
      const usdMoney = (value: number) => round2(value).toFixed(2);
      const localMoney = (value: number) =>
        roundBookingAmount(value, currency).toFixed(currencyFractionDigits(currency));
      const cashPlatformObligationUsd = round2(
        settlement.cashPlatformFeeDeductionUsd +
        settlement.cashPlatformTaxDeductionUsd,
      );
      const cashCommissionDebitUsd = round2(settlement.cashCommissionDeductionUsd);
      const cashWalletDebitUsd = round2(cashPlatformObligationUsd + cashCommissionDebitUsd);

      const applyOfflineWalletDeductions = async (): Promise<void> => {
        if (!settlement.isOffline || cashWalletDebitUsd <= 0) return;

        await client.query(`
          INSERT INTO provider_wallets (provider_id, available_balance, lifetime_earnings, currency, country_code)
          VALUES ($1, 0, 0, 'USD', $2)
          ON CONFLICT (provider_id) DO NOTHING
        `, [appt.provider_id, countryCode]);
        await client.query(
          `SELECT available_balance FROM provider_wallets WHERE provider_id = $1 FOR UPDATE`,
          [appt.provider_id],
        );

        if (cashPlatformObligationUsd > 0) {
          await client.query(`
            UPDATE provider_wallets
            SET available_balance = available_balance - $1,
                updated_at = NOW()
            WHERE provider_id = $2
          `, [cashPlatformObligationUsd, appt.provider_id]);
          const walletRes = await client.query(
            `SELECT available_balance FROM provider_wallets WHERE provider_id = $1`,
            [appt.provider_id],
          );
          await client.query(`
            INSERT INTO provider_ledger
              (provider_id, amount, entry_type, reference_id, description, balance_after, country_code)
            VALUES ($1, $2, 'cash_platform_fee_deduction', $3, $4, $5, $6)
          `, [
            appt.provider_id,
            -cashPlatformObligationUsd,
            appointmentId,
            `Cash settlement deduction — appt #${appt.appointment_number || appointmentId.slice(0, 8)}`,
            walletRes.rows[0]?.available_balance ?? 0,
            countryCode,
          ]);
        }

        if (cashCommissionDebitUsd > 0) {
          await client.query(`
            UPDATE provider_wallets
            SET available_balance = available_balance - $1,
                updated_at = NOW()
            WHERE provider_id = $2
          `, [cashCommissionDebitUsd, appt.provider_id]);
          const walletRes = await client.query(
            `SELECT available_balance FROM provider_wallets WHERE provider_id = $1`,
            [appt.provider_id],
          );
          await client.query(`
            INSERT INTO provider_ledger
              (provider_id, amount, entry_type, reference_id, description, balance_after, country_code)
            VALUES ($1, $2, 'commission_deduction', $3, $4, $5, $6)
          `, [
            appt.provider_id,
            -cashCommissionDebitUsd,
            appointmentId,
            `Cash settlement deduction — appt #${appt.appointment_number || appointmentId.slice(0, 8)}`,
            walletRes.rows[0]?.available_balance ?? 0,
            countryCode,
          ]);
        }
      };

      if (existing.rows[0]) {
        const alreadyAppliedUsd = Number(existing.rows[0].cash_wallet_debit_applied_usd ?? 0);
        if (settlement.isOffline && cashWalletDebitUsd > 0 && alreadyAppliedUsd <= 0) {
          await applyOfflineWalletDeductions();
          await client.query(`
            UPDATE provider_earnings
            SET cash_platform_fee_deduction_usd = $1,
                cash_platform_tax_deduction_usd = $2,
                cash_commission_deduction_usd = $3,
                cash_wallet_debit_applied_usd = $4,
                cash_platform_fee_applied_usd = $5,
                cash_platform_fee_applied_at = COALESCE(cash_platform_fee_applied_at, NOW())
            WHERE id = $6
          `, [
            usdMoney(settlement.cashPlatformFeeDeductionUsd),
            usdMoney(settlement.cashPlatformTaxDeductionUsd),
            usdMoney(settlement.cashCommissionDeductionUsd),
            usdMoney(cashWalletDebitUsd),
            usdMoney(settlement.cashPlatformFeeDeductionUsd),
            existing.rows[0].id,
          ]);
        }
        await client.query("COMMIT");
        return mapProviderEarningRow(existing.rows[0]);
      }

      let insertResult;
      try {
        insertResult = await client.query(`
          INSERT INTO provider_earnings (
            provider_id, appointment_id, total_amount, platform_fee, provider_earning,
            status, display_currency, display_amount, exchange_rate_used,
            service_earnings_amount_usd, tax_pass_through_amount_usd,
            provider_gross_earnings_amount_usd, provider_gross_earnings_amount_local,
            provider_net_earnings_amount_usd, provider_net_earnings_amount_local,
            service_tax_amount_usd,
             cash_platform_fee_deduction_usd, cash_platform_tax_deduction_usd,
             cash_commission_deduction_usd, gross_provider_payout_usd,
            settlement_amount_usd, payment_method
          )
           VALUES ($1,$2,$3,$4,$5,'pending',$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)
          ON CONFLICT (appointment_id) DO NOTHING
          RETURNING *
        `, [
          appt.provider_id,
          appt.id,
          usdMoney(totalAmountUsd),
          usdMoney(platformFeeUsd),
             // provider_earning remains the provider_earnings aggregate's
             // required settlement amount column.
             usdMoney(settlement.providerNetEarningsUsd),
          currency,
          localMoney(settlement.providerPayoutLocal),
          exchangeRate.toFixed(12),
           usdMoney(Math.max(0, settlement.providerNetEarningsUsd - settlement.serviceTaxPassThroughUsd)),
           usdMoney(settlement.serviceTaxPassThroughUsd),
            usdMoney(effectiveProviderGrossEarningsLocal / rateVal),
            localMoney(effectiveProviderGrossEarningsLocal),
           usdMoney(settlement.providerNetEarningsUsd),
           localMoney(settlement.providerNetEarningsLocal),
           usdMoney(settlement.serviceTaxPassThroughUsd),
          usdMoney(settlement.cashPlatformFeeDeductionUsd),
           usdMoney(settlement.cashPlatformTaxDeductionUsd),
           usdMoney(settlement.cashCommissionDeductionUsd),
          usdMoney(settlement.grossProviderPayoutUsd),
          settlement.isOffline ? usdMoney(0) : usdMoney(settlement.providerPayoutUsd),
          settlement.paymentMethod,
        ]);
      } catch (insertErr: any) {
        throw insertErr;
      }

      if (!insertResult.rows[0]) {
        const raced = await client.query(`SELECT * FROM provider_earnings WHERE appointment_id = $1 FOR UPDATE`, [appointmentId]);
        await client.query("COMMIT");
        return raced.rows[0] ? mapProviderEarningRow(raced.rows[0]) : null;
      }

       // Online bookings create withdrawable wallet income. Cash bookings are
       // paid directly to the provider, so they do not create wallet income;
       // instead, their platform fee, platform tax, and commission are debited
       // from the provider wallet exactly once in this same transaction.
       if (!settlement.isOffline) {
        await client.query(`
        INSERT INTO provider_wallets (provider_id, available_balance, lifetime_earnings, currency, country_code)
        VALUES ($1, $2, $2, 'USD', $3)
        ON CONFLICT (provider_id) DO UPDATE SET
          available_balance = provider_wallets.available_balance + $2,
          lifetime_earnings = provider_wallets.lifetime_earnings + $2,
          updated_at = NOW()
        `, [appt.provider_id, settlement.grossProviderPayoutUsd, countryCode]);
        const walletRes = await client.query(
        `SELECT available_balance FROM provider_wallets WHERE provider_id = $1 FOR UPDATE`,
        [appt.provider_id],
        );
        const balAfterIncome = Number(walletRes.rows[0]?.available_balance ?? 0);
        await client.query(`
        INSERT INTO provider_ledger
          (provider_id, amount, entry_type, reference_id, description, balance_after, country_code)
        VALUES ($1, $2, 'booking_income', $3, $4, $5, $6)
        `, [
        appt.provider_id,
        settlement.grossProviderPayoutUsd,
        appointmentId,
        `Booking income — includes patient-paid tax — appt #${appt.appointment_number || appointmentId.slice(0, 8)}`,
        balAfterIncome,
        countryCode,
        ]);
       } else {
         await applyOfflineWalletDeductions();
         await client.query(`
           UPDATE provider_earnings
            SET cash_wallet_debit_applied_usd = $1,
                cash_platform_fee_applied_usd = $2,
                cash_platform_fee_applied_at = COALESCE(cash_platform_fee_applied_at, NOW())
            WHERE id = $3
          `, [
            cashWalletDebitUsd.toFixed(2),
            usdMoney(settlement.cashPlatformFeeDeductionUsd),
            insertResult.rows[0].id,
          ]);
       }
      await client.query("COMMIT");
      return mapProviderEarningRow(insertResult.rows[0]);
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  async getProviderEarnings(providerId: string): Promise<ProviderEarning[]> {
    return db.select().from(providerEarnings)
      .where(eq(providerEarnings.providerId, providerId))
      .orderBy(desc(providerEarnings.createdAt));
  }

  async getAllProviderEarnings(): Promise<Array<ProviderEarning & { providerName?: string; appointmentNumber?: string | null }>> {
    const rows = await db
      .select({
        earning: providerEarnings,
        providerFirstName: users.firstName,
        providerLastName: users.lastName,
        appointmentNumber: appointments.appointmentNumber,
      })
      .from(providerEarnings)
      .leftJoin(providers, eq(providers.id, providerEarnings.providerId))
      .leftJoin(users, eq(users.id, providers.userId))
      .leftJoin(appointments, eq(appointments.id, providerEarnings.appointmentId))
      .orderBy(desc(providerEarnings.createdAt));

    return rows.map((r) => ({
      ...r.earning,
      providerName: [r.providerFirstName, r.providerLastName].filter(Boolean).join(" ") || undefined,
      appointmentNumber: r.appointmentNumber ?? null,
    }));
  }

  async getProviderEarningById(id: string): Promise<ProviderEarning | undefined> {
    const [row] = await db.select().from(providerEarnings)
      .where(eq(providerEarnings.id, id)).limit(1);
    return row;
  }

  async markEarningPaid(id: string, paidByUserId: string, payoutReference?: string): Promise<ProviderEarning | undefined> {
    const [updated] = await db.update(providerEarnings)
      .set({
        status: "paid",
        paidAt: new Date(),
        paidByUserId,
        payoutReference: payoutReference ?? null,
      })
      .where(eq(providerEarnings.id, id))
      .returning();

    if (updated) {
      try {
        const earningResult = await pool.query<{ payment_method: string | null; provider_net_earnings_amount_usd: string | null }>(`
          SELECT
            COALESCE(pe.payment_method, a.payment_method, p.payment_method, 'card') AS payment_method,
            pe.provider_net_earnings_amount_usd
          FROM provider_earnings pe
          JOIN appointments a ON a.id = pe.appointment_id
          LEFT JOIN LATERAL (
            SELECT payment_method
            FROM payments
            WHERE appointment_id = a.id
            ORDER BY created_at DESC
            LIMIT 1
          ) p ON true
          WHERE pe.id = $1
        `, [id]);
        if (OFFLINE_PAYMENT_METHODS.has(String(earningResult.rows[0]?.payment_method || "").toLowerCase())) {
          return updated;
        }
        const providerEarningAmt = Number(earningResult.rows[0]?.provider_net_earnings_amount_usd ?? 0);
        if (providerEarningAmt <= 0) return updated;
        await pool.query(`
          UPDATE provider_wallets SET
            available_balance = GREATEST(0, available_balance - $2),
            updated_at = NOW()
          WHERE provider_id = $1
        `, [updated.providerId, providerEarningAmt]);

        const walletRes = await pool.query(`SELECT available_balance FROM provider_wallets WHERE provider_id = $1`, [updated.providerId]);
        const balAfter = Number(walletRes.rows[0]?.available_balance ?? 0);

        await pool.query(`
          INSERT INTO provider_ledger (provider_id, amount, entry_type, reference_id, description, actor_id, balance_after, country_code)
          SELECT $1, $2, 'payout_deduction', pe.appointment_id::text,
                 'Earning marked as paid by admin' || CASE WHEN $3 IS NOT NULL THEN ' (ref: ' || $3 || ')' ELSE '' END,
                 $4, $5, COALESCE(p.country_code, 'HU')
          FROM provider_earnings pe
          JOIN providers p ON p.id = pe.provider_id
          WHERE pe.id = $6
        `, [updated.providerId, -providerEarningAmt, payoutReference ?? null, paidByUserId, balAfter, id]);
      } catch (wErr: any) {
        console.warn("[markEarningPaid] wallet/ledger update failed (non-fatal):", wErr?.message);
      }
    }

    return updated;
  }

  async getEarningsSummary(providerId?: string): Promise<{
    totalEarnings: string;
    pendingAmount: string;
    paidAmount: string;
    grossProviderPayout: string;
    platformRevenue: string;
    providerCommission: string;
    patientPlatformFees: string;
    totalPlatformRevenue: string;
    count: number;
  }> {
    const where = providerId
      ? "WHERE pe.provider_id = $1 AND COALESCE(pe.payment_method, a.payment_method, 'card') <> 'cash'"
      : "WHERE COALESCE(pe.payment_method, a.payment_method, 'card') <> 'cash'";
    const params = providerId ? [providerId] : [];
    const result = await pool.query(`
      SELECT
        COALESCE(SUM(COALESCE(pe.provider_net_earnings_amount_usd, 0)), 0) AS total_net,
        COALESCE(SUM(COALESCE(pe.provider_net_earnings_amount_usd, 0))
          FILTER (WHERE pe.status <> 'paid'), 0) AS pending_net,
        COALESCE(SUM(COALESCE(pe.provider_net_earnings_amount_usd, 0))
          FILTER (WHERE pe.status = 'paid'), 0) AS paid_net,
        COALESCE(SUM(COALESCE(
          pe.provider_gross_earnings_amount_usd,
          pe.gross_provider_payout_usd,
          0
        )), 0) AS gross_provider_payout,
        COALESCE(SUM(
          CASE
            WHEN a.commission_amount IS NOT NULL
              AND NULLIF(pe.exchange_rate_used::numeric, 0) IS NOT NULL
            THEN a.commission_amount::numeric / (CASE WHEN UPPER(COALESCE(a.booking_currency, pe.display_currency, a.display_currency, CASE WHEN pe.country_code::text = 'IR' THEN 'IRR' WHEN pe.country_code::text = 'HU' THEN 'HUF' ELSE '' END)) IN ('HUF','IRR','JPY','KRW') AND pe.exchange_rate_used::numeric < 1 THEN 1.0 / pe.exchange_rate_used::numeric ELSE pe.exchange_rate_used::numeric END)
            ELSE 0
          END
        ), 0) AS provider_commission,
        COUNT(*) AS earning_count
      FROM provider_earnings pe
      LEFT JOIN appointments a ON a.id = pe.appointment_id
      ${where}
    `, params);
    const row = result.rows[0] ?? {};
    const totalNet = Number(row.total_net ?? 0);
    const pendingNet = Number(row.pending_net ?? 0);
    const paidNet = Number(row.paid_net ?? 0);
    const providerCommission = Number(row.provider_commission ?? 0);
    const fixed = (n: number) => round2(n).toFixed(2);
    return {
      totalEarnings: fixed(totalNet),
      pendingAmount: fixed(pendingNet),
      paidAmount: fixed(paidNet),
      grossProviderPayout: fixed(Number(row.gross_provider_payout ?? 0)),
      // Kept internally for admin callers; provider routes strip this field.
      platformRevenue: "0.00",
      providerCommission: fixed(providerCommission),
      patientPlatformFees: "0.00",
      totalPlatformRevenue: "0.00",
      count: Number(row.earning_count ?? 0),
    };
  }

  // Find-or-create a time slot for an exact provider/date/time and atomically
  // mark it as booked. If the slot is already booked, throws.
  //
  // Sprint C20.0 — Optimistic Concurrency Control (OCC):
  //   Three-layer defence against microsecond races:
  //   L1 — pg_advisory_xact_lock: serialises all reservations for the same key at DB level
  //   L2 — SELECT FOR UPDATE: additional row-level lock inside the advisory lock window
  //   L3 — version-guarded UPDATE: if another session already incremented `version` between
  //        our SELECT and our UPDATE, the WHERE clause returns 0 rows → we throw and the
  //        appointment route catches it as a 409 Conflict.
  async reserveTimeSlot(
    providerId: string,
    date: string,
    startTime: string,
    endTime: string,
    requestedModality?: string | null,
  ): Promise<TimeSlot> {
    const modality = normalizeScheduleModality(requestedModality);
    return await db.transaction(async (tx) => {
      // L1: Advisory lock — serialises concurrent tx for the same provider/date/slot.
      const lockKey = `${providerId}|${date}|${startTime}`;
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`);

      // L2+OCC: Raw SQL SELECT so we can read `version` (not in Drizzle schema),
      // combined with FOR UPDATE for row-level locking.
      const sel = await tx.execute(sql`
        SELECT id,
               provider_id          AS "providerId",
               date,
               start_time           AS "startTime",
               end_time             AS "endTime",
               is_booked            AS "isBooked",
               is_blocked           AS "isBlocked",
               modality,
               COALESCE(version, 1) AS version
        FROM time_slots
        WHERE provider_id = ${providerId}
          AND date        = ${date}
          AND start_time  = ${startTime}
          AND (modality = ${modality} OR modality IS NULL)
        ORDER BY CASE WHEN modality = ${modality} THEN 0 ELSE 1 END
        FOR UPDATE
        LIMIT 1
      `);
      const rows = sel.rows as Array<{
        id: string; providerId: string; date: string; startTime: string; endTime: string;
        modality: string | null; isBooked: boolean; isBlocked: boolean; version: number;
      }>;

      if (rows.length > 0) {
        const row = rows[0];
        if (row.isBlocked) throw new Error("This time slot is unavailable.");
        if (row.isBooked) {
          // is_booked=true could be a stale flag left over from a cancellation
          // where the slot-release step failed silently. Verify against live appointments
          // before rejecting — if no active appointment exists, auto-heal the flag.
          const activeCheck = await tx.execute(sql`
            SELECT id FROM appointments
            WHERE provider_id = ${providerId}
              AND date = ${date}
              AND start_time = ${startTime}
              AND status IN ('pending', 'approved', 'confirmed', 'in_progress')
            LIMIT 1
          `);
          if ((activeCheck.rows as any[]).length > 0) {
            throw new Error("This time slot is already booked.");
          }
          // Stale flag — log and allow the booking to proceed (the UPDATE below
          // will atomically set is_booked=true again via version-guarded write).
          console.warn(`[slots] Auto-healing stale is_booked for provider ${providerId} on ${date} at ${startTime} (slot ${row.id})`);
        }

        // L3 — OCC: version-guarded UPDATE.
        // If `version` was incremented by another session since we read it, 0 rows
        // are affected → we abort with a 409-friendly error.
        const upd = await tx.execute(sql`
          UPDATE time_slots
          SET    is_booked = true,
                 version   = version + 1
          WHERE  id      = ${row.id}
            AND  version = ${row.version}
          RETURNING
            id,
            provider_id AS "providerId",
            date,
            start_time  AS "startTime",
            end_time    AS "endTime",
            is_booked   AS "isBooked",
            is_blocked  AS "isBlocked",
            modality
        `);
        if ((upd.rows as any[]).length === 0) {
          throw new Error("This time slot was just reserved by another member. Please choose a different time.");
        }
        return (upd.rows as any[])[0] as TimeSlot;
      }

      // Slot row does not exist yet — INSERT atomically with version = 1.
      try {
        const ins = await tx.execute(sql`
          INSERT INTO time_slots
            (provider_id, date, start_time, end_time, modality, is_booked, is_blocked, version)
          VALUES
            (${providerId}, ${date}, ${startTime}, ${endTime}, ${modality}, true, false, 1)
          RETURNING
            id,
            provider_id AS "providerId",
            date,
            start_time  AS "startTime",
            end_time    AS "endTime",
            is_booked   AS "isBooked",
            is_blocked  AS "isBlocked",
            modality
        `);
        return (ins.rows as any[])[0] as TimeSlot;
      } catch (err: any) {
        // Unique constraint violation: another transaction inserted the same slot
        // between our advisory lock and our insert (should be near-impossible but
        // we keep the safety net).
        const pgCode = err?.code ?? err?.cause?.code;
        if (pgCode === "23505") {
          throw new Error("This time slot is already booked.");
        }
        throw err;
      }
    });
  }

  async listProviderTimeOff(providerId: string): Promise<ProviderTimeOff[]> {
    return await db
      .select()
      .from(providerTimeOff)
      .where(eq(providerTimeOff.providerId, providerId))
      .orderBy(desc(providerTimeOff.startDate));
  }

  async createProviderTimeOff(data: InsertProviderTimeOff): Promise<ProviderTimeOff> {
    const [created] = await db.insert(providerTimeOff).values(data).returning();
    return created;
  }

  async deleteProviderTimeOff(id: string, providerId: string): Promise<boolean> {
    const result = await db
      .delete(providerTimeOff)
      .where(and(eq(providerTimeOff.id, id), eq(providerTimeOff.providerId, providerId)))
      .returning({ id: providerTimeOff.id });
    return result.length > 0;
  }

  async isProviderOnTimeOff(providerId: string, date: string): Promise<ProviderTimeOff | null> {
    const rows = await db
      .select()
      .from(providerTimeOff)
      .where(and(
        eq(providerTimeOff.providerId, providerId),
        lte(providerTimeOff.startDate, date),
        gte(providerTimeOff.endDate, date),
      ))
      .limit(1);
    return rows[0] || null;
  }

  async addSavedProvider(patientId: string, providerId: string): Promise<SavedProvider> {
    const existing = await db.select().from(savedProviders).where(and(
      eq(savedProviders.patientId, patientId),
      eq(savedProviders.providerId, providerId),
    )).limit(1);
    if (existing.length > 0) return existing[0];
    const [created] = await db.insert(savedProviders).values({ patientId, providerId }).returning();
    return created;
  }

  async removeSavedProvider(patientId: string, providerId: string): Promise<void> {
    await db.delete(savedProviders).where(and(
      eq(savedProviders.patientId, patientId),
      eq(savedProviders.providerId, providerId),
    ));
  }

  async listSavedProviders(patientId: string): Promise<ProviderWithUser[]> {
    const result = await db
      .select({ providers: providers, users: users })
      .from(savedProviders)
      .innerJoin(providers, eq(savedProviders.providerId, providers.id))
      .innerJoin(users, eq(providers.userId, users.id))
      .where(eq(savedProviders.patientId, patientId))
      .orderBy(desc(savedProviders.createdAt));
    return result.map(r => ({ ...r.providers, user: r.users }));
  }

  async isProviderSaved(patientId: string, providerId: string): Promise<boolean> {
    const rows = await db.select({ id: savedProviders.id }).from(savedProviders).where(and(
      eq(savedProviders.patientId, patientId),
      eq(savedProviders.providerId, providerId),
    )).limit(1);
    return rows.length > 0;
  }

  // Average minutes between appointment creation and the first non-pending status change.
  // We approximate by using updatedAt - createdAt for appointments that left "pending".
  async getProviderResponseTimeMinutes(providerId: string): Promise<number | null> {
    const recent = await db.select({
      createdAt: appointments.createdAt,
      updatedAt: appointments.updatedAt,
      status: appointments.status,
    })
      .from(appointments)
      .where(and(
        eq(appointments.providerId, providerId),
      ))
      .orderBy(desc(appointments.createdAt))
      .limit(20);

    const responded = recent.filter(a =>
      a.status !== "pending" &&
      a.createdAt && a.updatedAt &&
      a.updatedAt.getTime() > a.createdAt.getTime()
    );
    if (responded.length === 0) return null;
    const totalMinutes = responded.reduce((sum, a) =>
      sum + Math.round((a.updatedAt!.getTime() - a.createdAt!.getTime()) / 60000)
    , 0);
    return Math.round(totalMinutes / responded.length);
  }

  // ──────────── Notification preferences ────────────
  async getNotificationPreferences(userId: string): Promise<NotificationPreferences | undefined> {
    const [r] = await db.select().from(notificationPreferences).where(eq(notificationPreferences.userId, userId));
    return r;
  }
  async upsertNotificationPreferences(userId: string, data: Partial<InsertNotificationPreferences>): Promise<NotificationPreferences> {
    const existing = await this.getNotificationPreferences(userId);
    if (existing) {
      const [updated] = await db.update(notificationPreferences)
        .set({ ...data, updatedAt: new Date() } as any)
        .where(eq(notificationPreferences.userId, userId))
        .returning();
      return updated;
    }
    const [created] = await db.insert(notificationPreferences).values({ userId, ...data } as any).returning();
    return created;
  }

  // ──────────── Push subscriptions ────────────
  async addPushSubscription(data: InsertPushSubscription): Promise<PushSubscription> {
    // Replace if endpoint already exists for this user
    await db.delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, data.endpoint));
    const [created] = await db.insert(pushSubscriptions).values(data).returning();
    return created;
  }
  async removePushSubscription(endpoint: string, userId?: string): Promise<void> {
    if (userId) {
      await db
        .delete(pushSubscriptions)
        .where(and(eq(pushSubscriptions.endpoint, endpoint), eq(pushSubscriptions.userId, userId)));
      return;
    }
    await db.delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, endpoint));
  }
  async getPushSubscriptions(userId: string): Promise<PushSubscription[]> {
    return db.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, userId));
  }

  // ──────────── Provider office hours ────────────
  async getProviderOfficeHours(providerUserId: string): Promise<ProviderOfficeHours | undefined> {
    const [r] = await db.select().from(providerOfficeHours).where(eq(providerOfficeHours.providerUserId, providerUserId));
    return r;
  }
  async upsertProviderOfficeHours(providerUserId: string, data: Partial<InsertProviderOfficeHours>): Promise<ProviderOfficeHours> {
    const existing = await this.getProviderOfficeHours(providerUserId);
    if (existing) {
      const [updated] = await db.update(providerOfficeHours)
        .set({ ...data, updatedAt: new Date() } as any)
        .where(eq(providerOfficeHours.providerUserId, providerUserId))
        .returning();
      return updated;
    }
    const [created] = await db.insert(providerOfficeHours).values({ providerUserId, ...data } as any).returning();
    return created;
  }

  // ──────────── Mute / pin a realtime conversation ────────────
  async toggleConversationFlag(conversationId: string, userId: string, flag: "mute" | "pin", on: boolean): Promise<void> {
    const [c] = await db.select().from(realtimeConversations).where(eq(realtimeConversations.id, conversationId));
    if (!c) return;
    const col = flag === "mute" ? "mutedBy" : "pinnedBy";
    const cur = (c as any)[col] as string[] | null;
    const set = new Set(cur || []);
    if (on) set.add(userId); else set.delete(userId);
    const next = Array.from(set);
    await db.update(realtimeConversations)
      .set(flag === "mute" ? { mutedBy: next } : { pinnedBy: next })
      .where(eq(realtimeConversations.id, conversationId));
  }

  // ──────────── Admin broadcasts + delivery logs ────────────
  async createAdminBroadcast(data: InsertAdminBroadcast & { recipientCount?: number }): Promise<AdminBroadcast> {
    const [created] = await db.insert(adminBroadcasts).values(data as any).returning();
    return created;
  }
  async getRecentAdminBroadcasts(limit = 50): Promise<AdminBroadcast[]> {
    return db.select().from(adminBroadcasts).orderBy(desc(adminBroadcasts.createdAt)).limit(limit);
  }
  async getRecentDeliveryLogs(limit = 200): Promise<NotificationDeliveryLog[]> {
    return db.select().from(notificationDeliveryLogs).orderBy(desc(notificationDeliveryLogs.createdAt)).limit(limit);
  }

  // ──────────── Wallet (transactional) ────────────

  async getWalletByUserId(userId: string): Promise<Wallet | undefined> {
    const [w] = await db.select().from(wallets).where(eq(wallets.userId, userId));
    return w;
  }

  async getOrCreateWallet(userId: string): Promise<Wallet> {
    const existing = await this.getWalletByUserId(userId);
    if (existing) return existing;
    try {
      const [created] = await db
        .insert(wallets)
        .values({ userId, balance: "0.00", currency: "USD" })
        .returning();
      return created;
    } catch {
      // Race: another caller just inserted; re-read.
      const again = await this.getWalletByUserId(userId);
      if (!again) throw new Error("Failed to create wallet");
      return again;
    }
  }

  async getAllWallets(): Promise<Array<Wallet & { user: User }>> {
    const rows = await db
      .select({ wallet: wallets, user: users })
      .from(wallets)
      .innerJoin(users, eq(wallets.userId, users.id))
      .orderBy(desc(wallets.updatedAt));
    return rows.map(r => ({ ...r.wallet, user: r.user }));
  }

  async getWalletTransactions(userId: string, limit = 100): Promise<WalletTransaction[]> {
    return db
      .select()
      .from(walletTransactions)
      .where(eq(walletTransactions.userId, userId))
      .orderBy(desc(walletTransactions.createdAt))
      .limit(limit);
  }

  async getWalletTransactionByIdempotencyKey(key: string): Promise<WalletTransaction | undefined> {
    const [tx] = await db
      .select()
      .from(walletTransactions)
      .where(eq(walletTransactions.idempotencyKey, key))
      .limit(1);
    return tx;
  }

  // Internal helper: applies a signed delta inside a transaction with row lock.
  // Throws on insufficient funds or frozen wallet (for negative deltas).
  // Idempotent when `idempotencyKey` is supplied — returns the prior row instead
  // of double-applying.
  private async applyWalletDelta(args: {
    userId: string;
    deltaCents: number; // signed integer cents
    type: "topup" | "debit" | "refund" | "adjustment" | "reversal";
    description?: string;
    referenceType?: string;
    referenceId?: string | null;
    idempotencyKey?: string;
    createdById?: string | null;
    allowNegative?: boolean;
  }): Promise<{ wallet: Wallet; transaction: WalletTransaction }> {
    if (!Number.isFinite(args.deltaCents) || args.deltaCents === 0) {
      throw new Error("Wallet delta must be a non-zero amount");
    }
    return await db.transaction(async (tx) => {
      // Idempotency short-circuit (read inside the tx so we don't lose serialization).
      if (args.idempotencyKey) {
        const [existing] = await tx
          .select()
          .from(walletTransactions)
          .where(eq(walletTransactions.idempotencyKey, args.idempotencyKey))
          .limit(1);
        if (existing) {
          const [w] = await tx
            .select()
            .from(wallets)
            .where(eq(wallets.id, existing.walletId));
          return { wallet: w, transaction: existing };
        }
      }

      // Get-or-create wallet inside the tx, then row-lock it.
      let [wallet] = await tx
        .select()
        .from(wallets)
        .where(eq(wallets.userId, args.userId))
        .for("update");

      if (!wallet) {
        const [created] = await tx
          .insert(wallets)
          .values({ userId: args.userId, balance: "0.00", currency: "USD" })
          .returning();
        // Re-lock the freshly created row so subsequent updates serialize.
        const [locked] = await tx
          .select()
          .from(wallets)
          .where(eq(wallets.id, created.id))
          .for("update");
        wallet = locked;
      }

      if (wallet.isFrozen && args.deltaCents < 0 && args.type !== "adjustment") {
        throw new Error("Wallet is frozen");
      }

      const currentCents = roundToCents(Number(wallet.balance));
      const nextCents = currentCents + args.deltaCents;
      if (nextCents < 0 && !args.allowNegative) {
        throw new Error("Insufficient wallet balance");
      }

      const nextBalance = (nextCents / 100).toFixed(2);
      const signedAmount = (args.deltaCents / 100).toFixed(2);

      const [updated] = await tx
        .update(wallets)
        .set({ balance: nextBalance, updatedAt: new Date() })
        .where(eq(wallets.id, wallet.id))
        .returning();

      const [txRow] = await tx
        .insert(walletTransactions)
        .values({
          walletId: wallet.id,
          userId: args.userId,
          type: args.type,
          status: "completed",
          amount: signedAmount,
          balanceAfter: nextBalance,
          currency: wallet.currency,
          description: args.description ?? null,
          referenceType: args.referenceType ?? null,
          referenceId: args.referenceId ?? null,
          idempotencyKey: args.idempotencyKey ?? null,
          createdById: args.createdById ?? null,
        })
        .returning();

      return { wallet: updated, transaction: txRow };
    });
  }

  async topUpWallet(userId: string, amount: number, opts: {
    description?: string;
    referenceType?: string;
    referenceId?: string | null;
    idempotencyKey?: string;
    createdById?: string | null;
  }) {
    if (!(amount > 0)) throw new Error("Top-up amount must be positive");
    return this.applyWalletDelta({
      userId,
      deltaCents: roundToCents(amount),
      type: "topup",
      description: opts.description ?? "Wallet top-up",
      referenceType: opts.referenceType ?? "stripe_session",
      referenceId: opts.referenceId ?? null,
      idempotencyKey: opts.idempotencyKey,
      createdById: opts.createdById ?? null,
    });
  }

  async debitWallet(userId: string, amount: number, opts: {
    description: string;
    referenceType?: string;
    referenceId?: string | null;
    idempotencyKey?: string;
  }) {
    if (!(amount > 0)) throw new Error("Debit amount must be positive");
    return this.applyWalletDelta({
      userId,
      deltaCents: -roundToCents(amount),
      type: "debit",
      description: opts.description,
      referenceType: opts.referenceType ?? "appointment",
      referenceId: opts.referenceId ?? null,
      idempotencyKey: opts.idempotencyKey,
    });
  }

  async refundWallet(userId: string, amount: number, opts: {
    description: string;
    referenceType?: string;
    referenceId?: string | null;
    idempotencyKey?: string;
    createdById?: string | null;
  }) {
    if (!(amount > 0)) throw new Error("Refund amount must be positive");
    return this.applyWalletDelta({
      userId,
      deltaCents: roundToCents(amount),
      type: "refund",
      description: opts.description,
      referenceType: opts.referenceType ?? "appointment",
      referenceId: opts.referenceId ?? null,
      idempotencyKey: opts.idempotencyKey,
      createdById: opts.createdById ?? null,
    });
  }

  async adminAdjustWallet(userId: string, signedAmount: number, opts: { reason: string; adminId: string }) {
    if (!Number.isFinite(signedAmount) || signedAmount === 0) {
      throw new Error("Adjustment amount must be non-zero");
    }
    return this.applyWalletDelta({
      userId,
      deltaCents: roundToCents(signedAmount),
      type: "adjustment",
      description: opts.reason,
      referenceType: "admin",
      referenceId: opts.adminId,
      createdById: opts.adminId,
      allowNegative: false,
    });
  }

  // ──────────── Unread chat counts per conversation ────────────
  async getUnreadChatCounts(userId: string): Promise<Record<string, number>> {
    const rows = await db
      .select({ conversationId: realtimeMessages.conversationId, c: count() })
      .from(realtimeMessages)
      .innerJoin(realtimeConversations, eq(realtimeMessages.conversationId, realtimeConversations.id))
      .where(and(
        eq(realtimeMessages.isRead, false),
        sql`${realtimeMessages.senderId} <> ${userId}`,
        or(
          eq(realtimeConversations.participant1Id, userId),
          eq(realtimeConversations.participant2Id, userId),
        ),
      ))
      .groupBy(realtimeMessages.conversationId);
    const out: Record<string, number> = {};
    for (const r of rows) out[r.conversationId] = Number(r.c);
    return out;
  }

  // ──────────── Overdue invoice reminders ────────────

  async getInvoiceById(id: string): Promise<Invoice | undefined> {
    const [row] = await db.select().from(invoices).where(eq(invoices.id, id));
    return row;
  }

  async getOverdueInvoicesNeedingReminder(opts: { cooldownDays?: number; limit?: number } = {}): Promise<Invoice[]> {
    const cooldownDays = opts.cooldownDays ?? 7;
    const limit = opts.limit ?? 100;
    const cooldownCutoff = new Date(Date.now() - cooldownDays * 24 * 60 * 60 * 1000);
    const now = new Date();
    const rows = await db
      .select()
      .from(invoices)
      .where(and(
        sql`${invoices.status} NOT IN ('paid', 'cancelled', 'canceled', 'void', 'refunded')`,
        sql`COALESCE(${invoices.invoiceType}, 'service_invoice') <> 'commission_invoice'`,
        lt(invoices.dueDate, now),
        or(
          isNull(invoices.lastReminderAt),
          lt(invoices.lastReminderAt, cooldownCutoff),
        ),
      ))
      .orderBy(asc(invoices.dueDate))
      .limit(limit);
    return rows;
  }

  async markInvoiceReminderSent(invoiceId: string): Promise<void> {
    await db.update(invoices)
      .set({
        lastReminderAt: new Date(),
        reminderCount: sql`${invoices.reminderCount} + 1`,
      })
      .where(eq(invoices.id, invoiceId));
  }

  // ──────────── Referrals ────────────

  // 8-char base32 (Crockford) — easy to read, no I/L/O/U.
  private generateReferralCode(): string {
    const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
    let s = "";
    for (let i = 0; i < 8; i++) s += alphabet[Math.floor(Math.random() * alphabet.length)];
    return s;
  }

  async getOrCreateReferralCode(userId: string): Promise<string> {
    const [user] = await db.select().from(users).where(eq(users.id, userId));
    if (!user) throw new Error("User not found");
    if (user.referralCode) return user.referralCode;
    // Try a few times to dodge the (extremely unlikely) collision.
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = this.generateReferralCode();
      try {
        await db.update(users).set({ referralCode: code }).where(eq(users.id, userId));
        return code;
      } catch {
        // unique-violation — try again
      }
    }
    throw new Error("Could not generate referral code");
  }

  async getUserByReferralCode(code: string): Promise<User | undefined> {
    if (!code) return undefined;
    const [row] = await db.select().from(users).where(eq(users.referralCode, code.trim().toUpperCase()));
    return row;
  }

  async createReferral(data: InsertReferral): Promise<Referral> {
    const [row] = await db.insert(referrals).values(data as any).returning();
    return row;
  }

  async getReferralByReferredUser(referredUserId: string): Promise<Referral | undefined> {
    const [row] = await db.select().from(referrals).where(eq(referrals.referredUserId, referredUserId));
    return row;
  }

  async getReferralsByReferrer(referrerUserId: string): Promise<Referral[]> {
    return db.select().from(referrals)
      .where(eq(referrals.referrerUserId, referrerUserId))
      .orderBy(desc(referrals.createdAt));
  }

  async qualifyReferral(referredUserId: string, opts: {
    appointmentId: string;
    rewardAmount: number;
    rewardCurrency: string;
  }): Promise<Referral | undefined> {
    const existing = await this.getReferralByReferredUser(referredUserId);
    if (!existing || existing.status !== "pending") return existing;
    const [updated] = await db.update(referrals)
      .set({
        status: "qualified",
        rewardAmount: opts.rewardAmount.toFixed(2) as any,
        rewardCurrency: opts.rewardCurrency,
        qualifyingAppointmentId: opts.appointmentId,
        qualifiedAt: new Date(),
      })
      .where(and(eq(referrals.id, existing.id), eq(referrals.status, "pending")))
      .returning();
    return updated || existing;
  }

  async getReferralLeaderboard(limit = 25): Promise<Array<{
    userId: string; firstName: string | null; lastName: string | null; email: string;
    qualifiedCount: number; pendingCount: number; totalCredits: number; currency: string;
  }>> {
    // Aggregate in SQL for speed; one row per referrer.
    const rows = await db.execute(sql`
      SELECT
        r.referrer_user_id AS user_id,
        u.first_name,
        u.last_name,
        u.email,
        COUNT(*) FILTER (WHERE r.status = 'qualified')::int AS qualified_count,
        COUNT(*) FILTER (WHERE r.status = 'pending')::int   AS pending_count,
        COALESCE(SUM(CASE WHEN r.status = 'qualified' THEN r.reward_amount ELSE 0 END), 0)::float AS total_credits,
        COALESCE(MAX(r.reward_currency), 'USD') AS currency
      FROM referrals r
      JOIN users u ON u.id = r.referrer_user_id
      GROUP BY r.referrer_user_id, u.first_name, u.last_name, u.email
      ORDER BY qualified_count DESC, total_credits DESC
      LIMIT ${limit}
    `);
    // Drizzle returns either { rows } or the array directly depending on driver.
    const arr = (rows as any).rows ?? (rows as any);
    return arr.map((r: any) => ({
      userId: r.user_id,
      firstName: r.first_name,
      lastName: r.last_name,
      email: r.email,
      qualifiedCount: Number(r.qualified_count) || 0,
      pendingCount: Number(r.pending_count) || 0,
      totalCredits: Number(r.total_credits) || 0,
      currency: r.currency || "USD",
    }));
  }

  // ──────────── Waitlist ────────────

  async createWaitlistEntry(data: InsertWaitlistEntry): Promise<WaitlistEntry> {
    const [row] = await db.insert(waitlistEntries).values(data).returning();
    return row;
  }

  async getWaitlistEntry(id: string): Promise<WaitlistEntry | undefined> {
    const [row] = await db.select().from(waitlistEntries).where(eq(waitlistEntries.id, id));
    return row;
  }

  async getWaitlistEntriesByPatient(patientId: string): Promise<WaitlistEntry[]> {
    return db.select().from(waitlistEntries)
      .where(eq(waitlistEntries.patientId, patientId))
      .orderBy(desc(waitlistEntries.createdAt));
  }

  async getActiveWaitlistEntries(opts: {
    providerId: string; date: string; slotStartTime?: string; limit?: number;
  }): Promise<WaitlistEntry[]> {
    const conds: any[] = [
      eq(waitlistEntries.providerId, opts.providerId),
      eq(waitlistEntries.status, "active"),
      // Either entry has no preferred date OR matches this date.
      or(isNull(waitlistEntries.preferredDate), eq(waitlistEntries.preferredDate, opts.date)),
    ];
    // If we have a specific slot time, narrow further. Entries that didn't
    // express a window match anything; entries with a window must contain it.
    if (opts.slotStartTime) {
      conds.push(or(
        isNull(waitlistEntries.preferredStartTime),
        sql`${waitlistEntries.preferredStartTime} <= ${opts.slotStartTime}`,
      ));
      conds.push(or(
        isNull(waitlistEntries.preferredEndTime),
        sql`${waitlistEntries.preferredEndTime} >= ${opts.slotStartTime}`,
      ));
    }
    return db.select().from(waitlistEntries)
      .where(and(...conds))
      .orderBy(asc(waitlistEntries.createdAt))
      .limit(opts.limit ?? 5);
  }

  async updateWaitlistEntry(id: string, data: Partial<WaitlistEntry>): Promise<WaitlistEntry | undefined> {
    const [row] = await db.update(waitlistEntries).set(data).where(eq(waitlistEntries.id, id)).returning();
    return row;
  }

  async cancelPatientActiveWaitlistEntries(patientId: string, providerId: string): Promise<number> {
    const result = await db.update(waitlistEntries)
      .set({ status: "cancelled" } as any)
      .where(and(
        eq(waitlistEntries.patientId, patientId),
        eq(waitlistEntries.providerId, providerId),
        eq(waitlistEntries.status, "active"),
      ))
      .returning({ id: waitlistEntries.id });
    return result.length;
  }

  // ── Patient Documents ────────────────────────────────────────────────────────
  async createPatientDocument(data: InsertPatientDocument): Promise<PatientDocument> {
    const [row] = await db.insert(patientDocuments).values(data).returning();
    return row;
  }

  async getPatientDocument(id: string): Promise<PatientDocument | undefined> {
    const [row] = await db.select().from(patientDocuments).where(eq(patientDocuments.id, id));
    return row;
  }

  async getPatientDocuments(patientId: string, documentType?: string): Promise<PatientDocument[]> {
    const conds: any[] = [eq(patientDocuments.patientId, patientId)];
    if (documentType) conds.push(eq(patientDocuments.documentType, documentType));
    return db.select().from(patientDocuments)
      .where(and(...conds))
      .orderBy(desc(patientDocuments.createdAt));
  }

  async updatePatientDocument(id: string, data: Partial<PatientDocument>): Promise<PatientDocument | undefined> {
    const [row] = await db.update(patientDocuments)
      .set({ ...data, updatedAt: new Date() })
      .where(eq(patientDocuments.id, id))
      .returning();
    return row;
  }

  async deletePatientDocument(id: string): Promise<void> {
    await db.delete(patientDocuments).where(eq(patientDocuments.id, id));
  }

  async getPatientDocumentsSharedWithProvider(patientId: string, providerId: string): Promise<PatientDocument[]> {
    return db.select().from(patientDocuments)
      .where(and(
        eq(patientDocuments.patientId, patientId),
        sql`${providerId} = ANY(${patientDocuments.sharedWithProviderIds})`,
      ))
      .orderBy(desc(patientDocuments.createdAt));
  }

  async getAllPatientDocuments(opts?: { countryCode?: string; limit?: number; offset?: number }): Promise<PatientDocument[]> {
    const conds: any[] = [];
    if (opts?.countryCode) conds.push(eq(patientDocuments.countryCode, opts.countryCode));
    return db.select().from(patientDocuments)
      .where(conds.length ? and(...conds) : undefined)
      .orderBy(desc(patientDocuments.createdAt))
      .limit(opts?.limit ?? 50)
      .offset(opts?.offset ?? 0);
  }

  // provider media methods — see storage/provider-media.mixin.ts
  // packages methods — see storage/packages.mixin.ts
  // ── RBAC ─────────────────────────────────────────────────────────────────────
  async getAdminRoles(): Promise<AdminRole[]> {
    return db.select().from(adminRoles).orderBy(asc(adminRoles.name));
  }

  async getAdminRoleByName(name: string): Promise<AdminRole | undefined> {
    const [row] = await db.select().from(adminRoles)
      .where(eq(adminRoles.name, name)).limit(1);
    return row;
  }

  async createAdminRole(data: InsertAdminRole): Promise<AdminRole> {
    const [row] = await db.insert(adminRoles).values(data).returning();
    return row;
  }

  async getAllPermissions(): Promise<RbacPermission[]> {
    return db.select().from(rbacPermissions).orderBy(asc(rbacPermissions.module), asc(rbacPermissions.action));
  }

  async getRolePermissions(roleId: string): Promise<string[]> {
    const rows = await db.select({ key: rolePermissions.permissionKey })
      .from(rolePermissions)
      .where(eq(rolePermissions.roleId, roleId));
    return rows.map(r => r.key);
  }

  async getAdminAssignments(filters: { userId?: string; isActive?: boolean } = {}): Promise<AdminAssignment[]> {
    const conditions = [];
    if (filters.userId) conditions.push(eq(adminAssignments.userId, filters.userId));
    if (filters.isActive !== undefined) conditions.push(eq(adminAssignments.isActive, filters.isActive));
    const q = db.select().from(adminAssignments);
    return conditions.length > 0
      ? q.where(and(...conditions)).orderBy(desc(adminAssignments.createdAt))
      : q.orderBy(desc(adminAssignments.createdAt));
  }

  async getAdminAssignment(id: string): Promise<AdminAssignment | undefined> {
    const [row] = await db.select().from(adminAssignments)
      .where(eq(adminAssignments.id, id)).limit(1);
    return row;
  }

  async createAdminAssignment(data: InsertAdminAssignment): Promise<AdminAssignment> {
    const [row] = await db.insert(adminAssignments).values(data).returning();
    return row;
  }

  async updateAdminAssignment(id: string, data: Partial<InsertAdminAssignment>): Promise<AdminAssignment | undefined> {
    const [row] = await db.update(adminAssignments)
      .set({ ...data, updatedAt: new Date() })
      .where(eq(adminAssignments.id, id))
      .returning();
    return row;
  }

  async deleteAdminAssignment(id: string): Promise<void> {
    await db.delete(adminAssignments).where(eq(adminAssignments.id, id));
  }

  async getAdminUsersWithRoles(): Promise<any[]> {
    const result = await db.execute(sql`
      SELECT
        u.id, u.email, u.first_name, u.last_name, u.role, u.country_code,
        u.is_suspended, u.last_login_at, u.created_at,
        aa.id AS assignment_id, aa.is_active AS assignment_active,
        aa.country_code AS assignment_country, aa.expires_at, aa.notes,
        ar.id AS role_id, ar.name AS role_name, ar.display_name AS role_display_name
      FROM users u
      LEFT JOIN admin_assignments aa ON aa.user_id = u.id AND aa.is_active = true
      LEFT JOIN admin_roles ar ON ar.id = aa.role_id
      WHERE u.role IN ('admin','global_admin','country_admin')
      ORDER BY u.created_at DESC
    `);
    return result.rows as any[];
  }

  // ── Provider Buffer Settings ─────────────────────────────────────────────────
  async getProviderBufferSettings(
    providerId: string,
    practitionerId?: string | null,
  ): Promise<ProviderBufferSettings | undefined> {
    if (practitionerId) {
      const rows = await db.select().from(providerBufferSettings)
        .where(and(
          eq(providerBufferSettings.providerId, providerId),
          eq(providerBufferSettings.practitionerId, practitionerId),
        )).limit(1);
      if (rows[0]) return rows[0];
    }
    const rows = await db.select().from(providerBufferSettings)
      .where(and(
        eq(providerBufferSettings.providerId, providerId),
        isNull(providerBufferSettings.practitionerId),
      )).limit(1);
    return rows[0];
  }

  async upsertProviderBufferSettings(
    providerId: string,
    data: Partial<InsertProviderBufferSettings>,
    practitionerId?: string | null,
  ): Promise<ProviderBufferSettings> {
    const existing = await this.getProviderBufferSettings(providerId, practitionerId);
    if (existing) {
      const [updated] = await db.update(providerBufferSettings)
        .set({ ...data, updatedAt: new Date() })
        .where(eq(providerBufferSettings.id, existing.id))
        .returning();
      return updated;
    }
    const [created] = await db.insert(providerBufferSettings)
      .values({
        providerId,
        practitionerId: practitionerId ?? null,
        clinicBufferBefore: data.clinicBufferBefore ?? 0,
        clinicBufferAfter: data.clinicBufferAfter ?? 0,
        homeBufferBefore: data.homeBufferBefore ?? 15,
        homeBufferAfter: data.homeBufferAfter ?? 15,
        onlineBufferBefore: data.onlineBufferBefore ?? 0,
        onlineBufferAfter: data.onlineBufferAfter ?? 0,
        travelRadiusKm: data.travelRadiusKm ?? "0.00",
      })
      .returning();
    return created;
  }

  // ── Provider Blocks ──────────────────────────────────────────────────────────
  async getProviderBlocks(
    providerId: string,
    practitionerId?: string | null,
  ): Promise<ProviderBlock[]> {
    const conditions = [eq(providerBlocks.providerId, providerId)];
    if (practitionerId) {
      conditions.push(eq(providerBlocks.practitionerId, practitionerId));
    }
    return db.select().from(providerBlocks)
      .where(and(...conditions))
      .orderBy(desc(providerBlocks.startDatetime));
  }

  async getProviderBlock(id: string): Promise<ProviderBlock | undefined> {
    const [row] = await db.select().from(providerBlocks)
      .where(eq(providerBlocks.id, id)).limit(1);
    return row;
  }

  async createProviderBlock(data: InsertProviderBlock): Promise<ProviderBlock> {
    const [row] = await db.insert(providerBlocks).values(data).returning();
    return row;
  }

  async updateProviderBlock(
    id: string,
    data: Partial<InsertProviderBlock>,
  ): Promise<ProviderBlock | undefined> {
    const [row] = await db.update(providerBlocks)
      .set(data)
      .where(eq(providerBlocks.id, id))
      .returning();
    return row;
  }

  async deleteProviderBlock(id: string): Promise<void> {
    await db.delete(providerBlocks).where(eq(providerBlocks.id, id));
  }

  // ── Slot Holds ───────────────────────────────────────────────────────────────
  async createSlotHold(data: InsertAppointmentSlotHold): Promise<AppointmentSlotHold> {
    const [row] = await db.insert(appointmentSlotHolds).values(data).returning();
    return row;
  }

  async getSlotHold(id: string): Promise<AppointmentSlotHold | undefined> {
    const [row] = await db.select().from(appointmentSlotHolds)
      .where(eq(appointmentSlotHolds.id, id)).limit(1);
    return row;
  }

  async deleteSlotHold(id: string): Promise<void> {
    await db.delete(appointmentSlotHolds).where(eq(appointmentSlotHolds.id, id));
  }

  async deleteExpiredSlotHolds(): Promise<number> {
    const result = await db.delete(appointmentSlotHolds)
      .where(lt(appointmentSlotHolds.expiresAt, new Date()))
      .returning({ id: appointmentSlotHolds.id });
    return result.length;
  }

  async deletePatientSlotHolds(
    patientId: string,
    providerId: string,
    date: string,
  ): Promise<void> {
    await db.delete(appointmentSlotHolds)
      .where(and(
        eq(appointmentSlotHolds.patientId, patientId),
        eq(appointmentSlotHolds.providerId, providerId),
        eq(appointmentSlotHolds.date, date),
      ));
  }

  // ── DB-backed idempotency ─────────────────────────────────────────────────
  // ── Provider Wallet & Ledger ───────────────────────────────────────────────
  async getOrCreateProviderWallet(providerId: string): Promise<ProviderWallet> {
    const existing = await db.select().from(providerWallets)
      .where(eq(providerWallets.providerId, providerId)).limit(1);
    if (existing[0]) return existing[0];

    // Get country from provider record
    const res = await pool.query(`SELECT country_code FROM providers WHERE id = $1`, [providerId]);
    const countryCode = (res.rows[0]?.country_code || "HU") as any;

    // All provider wallet balances are stored in USD canonical currency.
    const [created] = await db.insert(providerWallets).values({
      providerId,
      availableBalance: "0.00",
      pendingBalance: "0.00",
      heldBalance: "0.00",
      lifetimeEarnings: "0.00",
      currency: "USD",
      isFrozen: false,
      countryCode,
    }).returning();
    return created;
  }

  async updateProviderWalletBalance(providerId: string, delta: { available?: number; held?: number; pending?: number; lifetime?: number }): Promise<void> {
    const parts: string[] = ["updated_at = NOW()"];
    const params: Array<string | number> = [providerId];
    const bindDelta = (column: string, raw: number | undefined) => {
      if (raw === undefined) return;
      const val = Number(raw);
      if (!Number.isFinite(val)) {
        throw new Error(`Invalid numeric delta for ${column}`);
      }
      params.push(val);
      parts.push(`${column} = GREATEST(0, ${column} + $${params.length}::numeric)`);
    };
    bindDelta("available_balance", delta.available);
    bindDelta("held_balance", delta.held);
    bindDelta("pending_balance", delta.pending);
    bindDelta("lifetime_earnings", delta.lifetime);
    await pool.query(
      `UPDATE provider_wallets SET ${parts.join(", ")} WHERE provider_id = $1`,
      params,
    );
  }

  async addProviderLedgerEntry(entry: InsertProviderLedger): Promise<ProviderLedger> {
    const [row] = await db.insert(providerLedger).values(entry).returning();
    return row;
  }

  async getProviderLedger(providerId: string, limit = 50, offset = 0): Promise<ProviderLedger[]> {
    return db.select().from(providerLedger)
      .where(eq(providerLedger.providerId, providerId))
      .orderBy(desc(providerLedger.createdAt))
      .limit(limit)
      .offset(offset);
  }

  async adjustProviderWallet(providerId: string, amount: number, entryType: string, description: string, actorId: string, referenceId?: string): Promise<ProviderWallet> {
    // Ensure wallet exists
    await this.getOrCreateProviderWallet(providerId);

    // Update balance (positive = credit, negative = debit)
    await pool.query(`
      UPDATE provider_wallets SET
        available_balance = GREATEST(0, available_balance + $2),
        updated_at = NOW()
      WHERE provider_id = $1
    `, [providerId, amount]);

    const walletRes = await pool.query(`SELECT * FROM provider_wallets WHERE provider_id = $1`, [providerId]);
    const wallet = walletRes.rows[0];

    // Ledger entry
    await pool.query(`
      INSERT INTO provider_ledger (provider_id, amount, entry_type, reference_id, description, actor_id, balance_after, country_code)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
    `, [providerId, amount, entryType, referenceId ?? null, description, actorId, wallet.available_balance, wallet.country_code]);

    const [updated] = await db.select().from(providerWallets)
      .where(eq(providerWallets.providerId, providerId)).limit(1);
    return updated;
  }

  async freezeProviderWallet(providerId: string, frozen: boolean, reason?: string): Promise<ProviderWallet | undefined> {
    const [updated] = await db.update(providerWallets)
      .set({ isFrozen: frozen, frozenReason: frozen ? (reason ?? null) : null, updatedAt: new Date() })
      .where(eq(providerWallets.providerId, providerId))
      .returning();
    return updated;
  }

  // ── Bug Reports ──────────────────────────────────────────────────────────────
  async createBugReport(data: InsertBugReport): Promise<BugReport> {
    const result = await pool.query<BugReport>(`
      INSERT INTO bug_reports
        (country_code, reported_by_user_id, reporter_role, title, description, steps_to_reproduce,
         category, severity, priority, status, page_url, browser_info, device_info, correlation_id,
         screenshot_url, screenshot_public_id, include_diagnostics)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'new',$10,$11,$12,$13,$14,$15,$16)
      RETURNING *`,
      [
        (data as any).countryCode ?? 'HU',
        data.reportedByUserId,
        (data as any).reporterRole ?? null,
        data.title,
        data.description,
        (data as any).stepsToReproduce ?? null,
        data.category ?? 'bug',
        data.severity ?? 'medium',
        data.priority ?? 'medium',
        (data as any).pageUrl ?? null,
        (data as any).browserInfo ?? null,
        (data as any).deviceInfo ?? null,
        (data as any).correlationId ?? null,
        (data as any).screenshotUrl ?? null,
        (data as any).screenshotPublicId ?? null,
        (data as any).includeDiagnostics ?? false,
      ],
    );
    return result.rows[0];
  }

  async getBugReport(id: string): Promise<BugReport | undefined> {
    const result = await pool.query(
      `SELECT br.*,
         TRIM(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')) AS reporter_name,
         u.email AS reporter_email,
         TRIM(COALESCE(a.first_name, '') || ' ' || COALESCE(a.last_name, '')) AS assignee_name,
         a.email AS assignee_email,
         (SELECT COUNT(*)::int FROM bug_report_comments c WHERE c.bug_report_id = br.id) AS comment_count
       FROM bug_reports br
       LEFT JOIN users u ON u.id = br.reported_by_user_id
       LEFT JOIN users a ON a.id = br.assigned_to
       WHERE br.id = $1 AND br.soft_deleted = false`,
      [id],
    );
    return result.rows[0];
  }

  async getBugReportsByUser(userId: string, opts?: { limit?: number; offset?: number }): Promise<{ reports: BugReport[]; total: number }> {
    const limit = Math.min(opts?.limit ?? 20, 100);
    const offset = opts?.offset ?? 0;
    const [rows, countRes] = await Promise.all([
      pool.query(
        `SELECT br.*,
           (SELECT COUNT(*)::int FROM bug_report_comments c WHERE c.bug_report_id = br.id) AS comment_count
         FROM bug_reports br
         WHERE br.reported_by_user_id = $1 AND br.soft_deleted = false
         ORDER BY br.last_activity_at DESC, br.created_at DESC
         LIMIT $2 OFFSET $3`,
        [userId, limit, offset],
      ),
      pool.query(`SELECT COUNT(*) FROM bug_reports WHERE reported_by_user_id = $1 AND soft_deleted = false`, [userId]),
    ]);
    return { reports: rows.rows, total: parseInt(countRes.rows[0].count) };
  }

  async getAdminBugReports(opts: {
    countryCode?: string | null;
    status?: string;
    severity?: string;
    priority?: string;
    category?: string;
    assignedTo?: string;
    search?: string;
    dateFrom?: string;
    dateTo?: string;
    sortBy?: string;
    limit?: number;
    offset?: number;
  }): Promise<{ reports: BugReport[]; total: number }> {
    const limit = Math.min(opts.limit ?? 20, 100);
    const offset = opts.offset ?? 0;
    const conditions: string[] = ["br.soft_deleted = false"];
    const params: any[] = [];
    let pi = 1;

    if (opts.countryCode) { conditions.push(`br.country_code = $${pi++}`); params.push(opts.countryCode); }
    if (opts.status)      { conditions.push(`br.status = $${pi++}`); params.push(opts.status); }
    if (opts.severity)    { conditions.push(`br.severity = $${pi++}`); params.push(opts.severity); }
    if (opts.priority)    { conditions.push(`br.priority = $${pi++}`); params.push(opts.priority); }
    if (opts.category)    { conditions.push(`br.category = $${pi++}`); params.push(opts.category); }
    if (opts.assignedTo === "unassigned") {
      conditions.push(`br.assigned_to IS NULL`);
    } else if (opts.assignedTo) {
      conditions.push(`br.assigned_to = $${pi++}`); params.push(opts.assignedTo);
    }
    if (opts.dateFrom)    { conditions.push(`br.created_at >= $${pi++}`); params.push(opts.dateFrom); }
    if (opts.dateTo)      { conditions.push(`br.created_at <= $${pi++}`); params.push(opts.dateTo); }
    if (opts.search)      {
      conditions.push(`(br.title ILIKE $${pi} OR br.description ILIKE $${pi} OR br.id::text ILIKE $${pi})`);
      params.push(`%${opts.search}%`); pi++;
    }

    const orderBy = (() => {
      switch (opts.sortBy) {
        case "newest":
          return "br.created_at DESC";
        case "oldest":
          return "br.created_at ASC";
        case "severity":
          return "CASE br.severity WHEN 'critical' THEN 1 WHEN 'high' THEN 2 WHEN 'medium' THEN 3 ELSE 4 END ASC, br.last_activity_at DESC";
        case "priority":
          return "CASE br.priority WHEN 'urgent' THEN 1 WHEN 'high' THEN 2 WHEN 'medium' THEN 3 ELSE 4 END ASC, br.last_activity_at DESC";
        default:
          return "br.last_activity_at DESC";
      }
    })();

    const where = conditions.join(" AND ");
    const baseQuery = `
      SELECT br.*,
        TRIM(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')) AS reporter_name,
        u.email AS reporter_email,
        TRIM(COALESCE(a.first_name, '') || ' ' || COALESCE(a.last_name, '')) AS assignee_name,
        (SELECT COUNT(*)::int FROM bug_report_comments c WHERE c.bug_report_id = br.id) AS comment_count
      FROM bug_reports br
      LEFT JOIN users u ON u.id = br.reported_by_user_id
      LEFT JOIN users a ON a.id = br.assigned_to
      WHERE ${where}`;

    const [rows, countRes] = await Promise.all([
      pool.query(`${baseQuery} ORDER BY ${orderBy} LIMIT $${pi} OFFSET $${pi+1}`, [...params, limit, offset]),
      pool.query(`SELECT COUNT(*) FROM bug_reports br WHERE ${where}`, params),
    ]);
    return { reports: rows.rows, total: parseInt(countRes.rows[0].count) };
  }

  async updateBugReport(id: string, data: Partial<BugReport>): Promise<BugReport | undefined> {
    const sets: string[] = ["updated_at = NOW()", "last_activity_at = NOW()"];
    const params: any[] = [];
    let pi = 1;
    const fieldMap: Record<string, string> = {
      status: "status", priority: "priority", severity: "severity", assignedTo: "assigned_to",
      resolutionNotes: "resolution_notes", adminNotes: "admin_notes",
      resolvedAt: "resolved_at", closedAt: "closed_at", softDeleted: "soft_deleted",
    };
    for (const [key, col] of Object.entries(fieldMap)) {
      if ((data as any)[key] !== undefined) {
        sets.push(`${col} = $${pi++}`);
        params.push((data as any)[key]);
      }
    }
    params.push(id);
    await pool.query(`UPDATE bug_reports SET ${sets.join(", ")} WHERE id = $${pi}`, params);
    return this.getBugReport(id);
  }

  async createBugReportComment(data: InsertBugReportComment): Promise<BugReportComment> {
    const result = await pool.query<BugReportComment>(`
      INSERT INTO bug_report_comments (bug_report_id, user_id, role, message, attachment_url)
      VALUES ($1,$2,$3,$4,$5) RETURNING *`,
      [data.bugReportId, data.userId, (data as any).role ?? null, data.message, (data as any).attachmentUrl ?? null],
    );
    // Bump last_activity_at on parent
    await pool.query(`UPDATE bug_reports SET last_activity_at = NOW(), updated_at = NOW() WHERE id = $1`, [data.bugReportId]);
    return result.rows[0];
  }

  async getBugReportComments(bugReportId: string): Promise<BugReportComment[]> {
    const result = await pool.query(`
      SELECT c.*, u.first_name || ' ' || u.last_name AS author_name, u.avatar_url AS author_avatar
      FROM bug_report_comments c
      LEFT JOIN users u ON u.id = c.user_id
      WHERE c.bug_report_id = $1
      ORDER BY c.created_at ASC`,
      [bugReportId],
    );
    return result.rows;
  }

  private idempotencyColumnsCache: Set<string> | null = null;

  private async getIdempotencyColumns(forceRefresh = false): Promise<Set<string> | null> {
    if (this.idempotencyColumnsCache && !forceRefresh) return this.idempotencyColumnsCache;
    try {
      const result = await pool.query<{ column_name: string }>(
        `SELECT column_name
           FROM information_schema.columns
          WHERE table_schema = current_schema()
            AND table_name = 'idempotency_keys'`,
      );
      if (!result.rows.length) {
        this.idempotencyColumnsCache = null;
        return null;
      }
      this.idempotencyColumnsCache = new Set(result.rows.map((r) => r.column_name));
      return this.idempotencyColumnsCache;
    } catch (err: any) {
      console.warn("[idem] failed to inspect idempotency_keys schema:", err?.message);
      return null;
    }
  }

  async checkIdempotencyKey(key: string, scope: string): Promise<{ status: number; body: any } | null> {
    try {
      const cols = await this.getIdempotencyColumns();
      if (!cols || !cols.has("key") || !cols.has("response_body") || !cols.has("expires_at")) {
        return null;
      }
      const statusCol = cols.has("status")
        ? "status"
        : cols.has("response_status")
          ? "response_status"
          : null;
      const selectStatus = statusCol ? `${statusCol} AS status` : "201 AS status";
      const params: any[] = [key];
      const where = cols.has("scope")
        ? (params.push(scope), `key = $1 AND scope = $2 AND expires_at > NOW()`)
        : `key = $1 AND expires_at > NOW()`;
      const result = await pool.query<{ status: number; response_body: any }>(
        `SELECT ${selectStatus}, response_body FROM idempotency_keys WHERE ${where}`,
        params,
      );
      if (!result.rows[0]) return null;
      return { status: Number(result.rows[0].status) || 201, body: result.rows[0].response_body };
    } catch (err: any) {
      if (err?.code === "42703") {
        this.idempotencyColumnsCache = null;
      }
      console.warn("[idem] checkIdempotencyKey degraded:", err?.message);
      return null;
    }
  }

  async setIdempotencyKey(key: string, scope: string, userId: string, status: number, body: any, expiresAtMs: number): Promise<void> {
    try {
      const cols = await this.getIdempotencyColumns();
      if (!cols || !cols.has("key") || !cols.has("expires_at")) return;

      const insertCols: string[] = ["key"];
      const insertVals: any[] = [key];
      if (cols.has("scope")) {
        insertCols.push("scope");
        insertVals.push(scope);
      }
      if (cols.has("user_id")) {
        insertCols.push("user_id");
        insertVals.push(userId);
      }
      if (cols.has("status")) {
        insertCols.push("status");
        insertVals.push(status);
      }
      if (cols.has("response_status")) {
        insertCols.push("response_status");
        insertVals.push(status);
      }
      if (cols.has("response_body")) {
        insertCols.push("response_body");
        insertVals.push(JSON.stringify(body));
      }
      insertCols.push("expires_at");
      insertVals.push(new Date(expiresAtMs));

      const placeholders = insertCols.map((_, idx) => `$${idx + 1}`).join(", ");
      await pool.query(
        `INSERT INTO idempotency_keys (${insertCols.join(", ")})
         VALUES (${placeholders})
         ON CONFLICT DO NOTHING`,
        insertVals,
      );
      // Opportunistic cleanup: prune expired keys (fire-and-forget, no await)
      pool.query(`DELETE FROM idempotency_keys WHERE expires_at < NOW()`).catch(() => {});
    } catch (err: any) {
      if (err?.code === "42703") {
        this.idempotencyColumnsCache = null;
      }
      console.warn("[idem] setIdempotencyKey degraded:", err?.message);
    }
  }
}

export const storage = new DatabaseStorage();
