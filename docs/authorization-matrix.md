# Authorization matrix (generated)

> **Status: Generated document — do not edit by hand.**
> Produced by `scripts/generate-auth-matrix.mjs`; CI fails if this
> file is stale. Guard detection is file-level: it answers "which
> auth guards does this entry point's file call," not which guard
> wraps which line. RLS remains the authoritative layer beneath
> all of it (`can_view()` + per-table policies). The hand-written
> 2026-05-04 matrix with per-row analysis is preserved at
> `docs/history/authorization-matrix-2026-05-04.md`.

## Middleware (`proxy.js`)

Runs on every matched request. Detected: session refresh only.

## HTTP route handlers

| Path | Methods | Guards (file-level) |
|---|---|---|
| `/api/admin/lessons/generate` | — | requireRole[admin] |
| `/api/admin/questions-v2/generate` | — | requireServiceRole |
| `/api/admin/sync-lessonworks` | — | requireRole[admin] + service client (RLS bypass) |
| `/api/billing/create-checkout` | — | requireUser |
| `/api/billing/create-portal` | — | requireUser |
| `/api/bluebook/parse` | — | requireRole[admin|contributor|manager|teacher] |
| `/api/cron/reconcile-subscriptions` | — | requireRole[admin] + service client (RLS bypass) |
| `/api/cron/repace` | — | requireRole[admin] + service client (RLS bypass) |
| `/api/external/score-report/[attemptId]` | GET | requireExternalApiAccess + service client (RLS bypass) |
| `/api/practice-test/time-ping` | POST | requireUser |
| `/api/practice/error-notes` | POST | requireUser |
| `/api/practice/time-ping` | — | requireUser + rateLimit |
| `/api/public/students/[studentId]/practice-data` | GET | requireExternalApiAccess + service client (RLS bypass) |
| `/api/public/students/provision` | POST | requireExternalApiAccess + service client (RLS bypass) |
| `/api/public/students/search` | GET | requireExternalApiAccess + service client (RLS bypass) |
| `/api/signup` | POST | rateLimit + service client (RLS bypass) |
| `/api/teacher/feedback` | POST | requireRole(FEEDBACK_ROLES) + assertWriter |
| `/api/teacher/lessons/block-assist` | — | requireRole[admin|manager|teacher] + assertWriter + rateLimit |
| `/api/teacher/student/[studentId]/upload-bluebook` | — | requireServiceRole |
| `/api/webhooks/stripe` | POST | stripe signature + service client (RLS bypass) |
| `/auth/callback` | GET | ⚠️ **none detected** |
| `/auth/confirm/verify` | POST | ⚠️ **none detected** |
| `/auth/demo/[persona]` | GET | service client (RLS bypass) |
| `/auth/setup/verify` | POST | rateLimit + service client (RLS bypass) |

## Server Actions

| Module | Exported actions | Guards (file-level) |
|---|---|---|
| `app/(admin)/admin/act/forms/actions.ts` | `setActFormFormat`, `setActFormKind`, `setActFormDisplayName` | requireRole[admin] |
| `app/(admin)/admin/act/imports/[jobId]/actions.ts` | `parseEnglish`, `parseMath`, `parseReading`, `parseScience`, `parseScaleAction`, `addJobFile` | requireRole[admin] |
| `app/(admin)/admin/act/imports/[jobId]/review/actions.ts` | `saveDraft`, `approveDraft`, `bulkApprove`, `unapproveDraft`, `rejectDraft`, `finalizeJob` | requireRole[admin] |
| `app/(admin)/admin/act/imports/actions.ts` | `createImportJob`, `deleteImportJob` | requireRole[admin] |
| `app/(admin)/admin/act/questions/actions.ts` | `saveActQuestion`, `setActQuestionBroken`, `retireActQuestion`, `restoreActQuestion` | requireRole[admin] |
| `app/(admin)/admin/act/questions/difficulty-actions.ts` | `estimateActDifficultyBatch` | requireRole[admin] |
| `app/(admin)/admin/act/rationales/actions.ts` | `generateActRationaleBatch`, `regenerateActRationale`, `saveActRationaleDraft`, `approveActRationale`, `rejectActRationale`, `bulkApproveActRationales` | requireRole[admin] |
| `app/(admin)/admin/act/score-conversion/actions.ts` | `upsertConversionRows`, `deleteConversionTable`, `createConversionForm` | requireRole[admin] |
| `app/(admin)/admin/concept-tags/actions.ts` | `renameConceptTag`, `deleteConceptTag`, `mergeConceptTags` | requireRole[admin] |
| `app/(admin)/admin/content/actions.js` | `addScoreConversions`, `deleteScoreConversion`, `updateTestThresholds`, `saveSkillLearnability` | requireRole[admin] |
| `app/(admin)/admin/content/drafts/[draftId]/actions.js` | `saveDraft`, `promoteDraft`, `rejectDraft` | requireRole[admin] |
| `app/(admin)/admin/content/units/actions.ts` | `updateCurriculumUnitSettings`, `moveCurriculumUnit` | requireRole[admin] |
| `app/(admin)/admin/curriculum/actions.ts` | `addUnitStep`, `updateUnitStep`, `deleteUnitStep`, `moveUnitStep`, `resetUnitSyllabus`, `setUnitSyllabusFlag` | requireRole[admin] |
| `app/(admin)/admin/lessons/[lessonId]/actions.js` | `updateLessonMetadata`, `saveLessonBlocks`, `searchQuestionBank`, `getQuestionById`, `deleteLesson`, `addLessonTopic`, `addLessonTechnique`, `removeLessonTechnique`, `removeLessonTopic` | requireRole[admin] |
| `app/(admin)/admin/lessons/[lessonId]/import/actions.js` | `importBlocksIntoLesson` | requireRole[admin] |
| `app/(admin)/admin/lessons/actions.js` | `createLesson` | requireRole[admin] |
| `app/(admin)/admin/lessons/efficacy-actions.ts` | `refreshEfficacy` | requireServiceRole |
| `app/(admin)/admin/lessons/generate/actions.ts` | `savePromptTemplate`, `resetPromptTemplate`, `saveGeneratedLesson` | requireRole[admin] |
| `app/(admin)/admin/lessons/import/actions.js` | `createLessonFromSpec` | requireRole[admin] |
| `app/(admin)/admin/lessons/review/[revisionId]/actions.ts` | `requestRevisionChanges`, `rejectRevision`, `publishRevision` | requireRole[admin] + assertWriter |
| `app/(admin)/admin/questions/import/actions.ts` | `compareImport`, `compareCollegeBoardImport`, `loadMathPilot`, `applyImportedPresentation` | requireRole[admin] + assertWriter |
| `app/(admin)/admin/questions/import/set-actions.ts` | `listImportSets`, `createImportSet`, `changeSetAccess`, `insertImportedQuestion`, `publishImportDraft`, `searchImportUsers` | requireRole[admin] + assertWriter |
| `app/(admin)/admin/questions/new/actions.js` | `listQuestionSources`, `createQuestion` | requireRole[admin] |
| `app/(admin)/admin/reading-coach/actions.ts` | `importReadingCoachSpec`, `publishReadingCoachVersionAction`, `archiveReadingCoachItemAction` | requireRole[admin] |
| `app/(admin)/admin/techniques/actions.ts` | `createTechnique`, `updateTechnique`, `deleteTechnique`, `moveTechnique` | requireRole[admin] |
| `app/(admin)/admin/users/[userId]/actions.js` | `updateProfileFields`, `changeRole`, `toggleActive`, `banUser`, `unbanUser`, `deleteUser`, `assignTeacherStudent`, `setLinkSponsorship`, `unassignTeacherStudent`, `assignManagerTeacher`, `unassignManagerTeacher`, `setTestFlag`, `manageTestStudent` | requireRole[admin] + requireServiceRole + rateLimit |
| `app/(admin)/admin/users/[userId]/login-actions.ts` | `sendLoginSetupEmail`, `setLoginEmail` | requireServiceRole + rateLimit |
| `app/(admin)/admin/users/[userId]/simulation-actions.ts` | `loadSimulations`, `simulateAttempt` | requireRole[admin] + requireServiceRole + rateLimit |
| `app/(admin)/admin/users/codes/actions.js` | `createTeacherCode`, `revokeTeacherCode`, `inviteStudent`, `revokeStudentInvite` | requireRole[admin] |
| `app/(student)/assignments/[id]/actions.js` | `startAssignmentPractice`, `startAssignmentActTest` | requireUser + rateLimit |
| `app/(student)/dashboard/task-actions.ts` | `startPlanTask`, `markTaskDone` | requireUser + rateLimit |
| `app/(student)/learn/[lessonId]/actions.js` | `markBlockComplete`, `markLessonComplete`, `createLessonPracticeDrill` | requireUser + rateLimit |
| `app/(student)/learn/[lessonId]/page.js` | — | requireUser |
| `app/(student)/notes/actions.ts` | `createNote`, `updateNote`, `deleteNote`, `upsertNoteForQuestion` | requireUser |
| `app/(student)/performance/actions.ts` | `addTestDateAction`, `studyForDateAction`, `removeTestDateAction`, `addOfficialScoreAction`, `removeOfficialScoreAction`, `addActScoreAction`, `removeActScoreAction` | requireRole[practice|student] + assertWriter |
| `app/(student)/plan/actions.ts` | `adjustPlanAction`, `rebuildPlanAction` | requireUser |
| `app/(student)/practice/start/actions.js` | `countAvailable`, `createSession`, `countAvailableAct`, `createActSession` | requireUser + rateLimit |
| `app/(student)/practice/test/actions.js` | `startTestAttempt`, `recordItemAnswer`, `toggleMarkForReview`, `pauseTestModule`, `resumeTestModule`, `finishModule` | requireUser + rateLimit |
| `app/(student)/practice/tests/actions.ts` | `startActPracticeTest`, `startActSection`, `abandonActPracticeTest` | requireUser + rateLimit |
| `app/(student)/review/actions.js` | `createWeakQueueDrill`, `createSkillDrill`, `createActWeakQueueDrill`, `createActCategoryDrill` | requireUser + rateLimit |
| `app/(student)/review/queue-actions.ts` | `createDueReviewSession` | requireUser + rateLimit |
| `app/(student)/welcome/actions.ts` | `startIntakeAction`, `saveAnswerAction`, `saveTargetsAction`, `saveAssessmentAction`, `buildPlanAction`, `activateFirstPlanAction`, `setAsideAction` | requireUser |
| `app/(tutor)/tutor/assignments/[id]/actions.js` | `deleteStudentAssignment`, `addAssignmentMembers`, `submitAssignmentOnBehalf`, `archiveAssignment` | requireRole[admin|manager|teacher] + requireUser + assertWriter |
| `app/(tutor)/tutor/assignments/[id]/reassign-actions.ts` | `reassignAssignment` | requireRole[admin|manager|teacher] |
| `app/(tutor)/tutor/assignments/list-actions.ts` | `applyAssignmentListAction` | requireRole[admin|manager|teacher] + assertWriter |
| `app/(tutor)/tutor/assignments/new/actions.ts` | `createAssignment` | requireUser + rateLimit |
| `app/(tutor)/tutor/assignments/new/catalog-actions.ts` | `loadActCatalog` | requireRole[admin|manager|teacher] |
| `app/(tutor)/tutor/assignments/new/template-actions.ts` | `deleteAssignmentTemplate` | requireRole[admin|manager|teacher] |
| `app/(tutor)/tutor/dashboard/notification-actions.ts` | `openTutorNotification` | requireRole[admin|manager|teacher] |
| `app/(tutor)/tutor/lesson-packs/actions.ts` | `createPack`, `renamePack`, `deletePack`, `duplicatePack`, `setPackTestType`, `addQuestionsToPack`, `removeQuestionsFromPack`, `reorderPackQuestions`, `restoreQuestionsToPack`, `searchQuestions`, `getQuestionPreview` | requireRole[admin|manager|teacher] + assertWriter + rateLimit |
| `app/(tutor)/tutor/lessons/actions.ts` | `createNewLessonDraft`, `proposeLessonEdit` | requireRole[manager|teacher] + assertWriter |
| `app/(tutor)/tutor/lessons/drafts/[revisionId]/actions.ts` | `updateRevisionMetadata`, `saveRevisionBlocks`, `saveRevisionDraft`, `addRevisionTopic`, `removeRevisionTopic`, `addRevisionTechnique`, `removeRevisionTechnique`, `deleteRevision`, `submitRevision`, `submitRevisionFromBuilder` | requireRole[manager|teacher] + assertWriter |
| `app/(tutor)/tutor/roster/actions.ts` | `updateStudentProfile` | requireRole[admin|manager|teacher] + requireServiceRole |
| `app/(tutor)/tutor/roster/invite-actions.ts` | `inviteStudentToRoster`, `revokeRosterInvitation` | requireRole[admin|manager|teacher] + assertWriter |
| `app/(tutor)/tutor/roster/membership-actions.ts` | `removeStudentFromRoster` | requireRole[admin|manager|teacher] + assertWriter |
| `app/(tutor)/tutor/students/[studentId]/(profile)/plan/actions.ts` | `generatePlanAction`, `activatePlanAction`, `moveTaskAction`, `removeTaskAction`, `swapSkillAction`, `addTaskAction`, `regenerateWeekAction`, `moveUnitAction`, `removeUnitAction` | requireRole[admin|manager|teacher] |
| `app/(tutor)/tutor/students/[studentId]/act-score-actions.ts` | `addActOfficialScore`, `removeActOfficialScore` | requireRole[admin|manager|teacher] + assertWriter |
| `app/(tutor)/tutor/students/[studentId]/actions.js` | `importStudentPracticeHistory`, `addTestRegistration`, `removeTestRegistration`, `addOfficialScore`, `deleteStudentPracticeTest`, `updateOfficialScoreDomains`, `removeOfficialScore` | requireUser + assertWriter + requireServiceRole |
| `app/(tutor)/tutor/tagging/[unitId]/actions.ts` | `loadTaggingQuestion` | requireRole[admin|manager] |
| `app/(tutor)/tutor/training/assignments/[id]/actions.js` | `startTrainingAssignment` | requireUser + rateLimit |
| `app/(tutor)/tutor/training/practice/actions.js` | `createTrainingSession`, `countAvailable` | requireUser + rateLimit |
| `app/(tutor)/tutor/training/review/actions.js` | `createTrainingWeakQueueDrill`, `createTrainingSkillDrill` | requireUser + rateLimit |
| `app/account/actions.js` | `updateProfile`, `updateDetourPreference`, `updateTimeAccommodation`, `updateEmail`, `addTeacherCode`, `leaveTeacher` | requireUser |
| `lib/act-as/actions.ts` | `startActAs`, `endActAs` | requireUser + requireServiceRole + rateLimit |
| `lib/bluebook/submission-actions.ts` | `crossCheckAttempt`, `loadAttemptEntryView`, `createHtmlUploadSubmission`, `createAttemptLinkedSubmission`, `createManualGridSubmission`, `reviewSubmission`, `artifactDownloadUrl`, `promoteSubmission` | requireRole[...CONTRIBUTOR_ROLES|...STAFF_ROLES] + requireServiceRole |
| `lib/lesson/editor-question-actions.ts` | `searchLessonEditorQuestions`, `getLessonEditorQuestion` | requireRole[admin|manager|teacher] |
| `lib/plan/plan-actions.ts` | `generateStudyPlan`, `activatePlan`, `proposeRepace` | requireUser |
| `lib/plan/plan-edit-actions.ts` | `movePlanTask`, `addManualPlanTask`, `addUnitSyllabusToWeek`, `removePlanTask`, `swapPlanTaskSkill`, `movePlanUnit`, `removePlanUnit`, `regeneratePlanWeek` | requireUser |
| `lib/practice-test/load-test-question-action.ts` | `loadTestQuestionAction` | requireUser |
| `lib/practice-test/score-actions.ts` | `recalculateScore` | requireServiceRole |
| `lib/practice/act-session-clock-actions.ts` | `pauseActSession`, `resumeActSession` | requireUser |
| `lib/practice/broken-actions.js` | `loadBrokenDataAction`, `flagQuestionBroken`, `saveQuestionCorrections` | requireRole[admin|manager] |
| `lib/practice/concept-tags-actions.ts` | `addConceptTag`, `removeConceptTagFromQuestion` | requireRole[admin|manager] |
| `lib/practice/desmos-actions.ts` | `saveDesmosState`, `deleteDesmosState` | requireRole[admin|manager] |
| `lib/practice/error-notes-actions.ts` | `saveErrorNote`, `getErrorNote` | requireUser |
| `lib/practice/flashcards-actions.ts` | `listFlashcardSets`, `listFlashcards`, `createFlashcard`, `updateFlashcard`, `deleteFlashcard`, `rateFlashcard`, `createFlashcardSet` | requireUser |
| `lib/practice/load-question-action.ts` | `loadQuestionAction` | requireUser |
| `lib/practice/question-notes-actions.ts` | `addQuestionNote`, `updateQuestionNote`, `deleteQuestionNote` | requireRole[admin|manager|teacher] |
| `lib/practice/question-search-actions.ts` | `searchQuestions`, `listConceptTagsForSearch` | requireUser |
| `lib/practice/question-stats-actions.ts` | `loadQuestionStatsAction` | requireRole[admin|manager|teacher] |
| `lib/practice/question-technique-actions.ts` | `setQuestionTechniques` | requireRole[admin|manager] |
| `lib/practice/session-actions.ts` | `submitAnswer`, `submitPracticeSession`, `savePlanPracticePosition`, `abandonPracticeSession`, `togglePracticeMark`, `getDetourOptions`, `injectEasierQuestion` | requireUser + rateLimit |
| `lib/practice/test-type-actions.ts` | `switchTestType` | requireUser |
| `lib/tutor/review-actions.ts` | `setAssignmentReviewed`, `setPracticeWorkReviewed` | requireRole[admin|manager|teacher] + assertWriter |

## Attention list

Entry points with **no detected guard** (verify each is
deliberately public, or fix):

- Route `/auth/callback` (app/auth/callback/route.js)
- Route `/auth/confirm/verify` (app/auth/confirm/verify/route.ts)

_24 route handlers, 84 server-action modules enumerated._
