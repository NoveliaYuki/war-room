package service

import (
	"strings"

	"war-room/backend/pkg/models"
)

// jobTexts points at the free-text fields of a job request, so a create and an
// update share one set of limits. Absent fields are nil and are skipped.
type jobTexts struct {
	company, position, currency                  *string
	recruiterName, recruiterAgency, recruiterTel *string
	avatarSeed, keyword, expectedSalary          *string
	description, overview, interviewNotes        *string
	reasons, experience                          *string
}

func (t jobTexts) rules() []textRule {
	return []textRule{
		{"company_name", t.company, MaxShortTextRunes}, {"position_title", t.position, MaxShortTextRunes},
		{"salary_currency", t.currency, MaxCurrencyRunes}, {"recruiter_name", t.recruiterName, MaxShortTextRunes},
		{"recruiter_agency", t.recruiterAgency, MaxShortTextRunes}, {"recruiter_contact", t.recruiterTel, MaxShortTextRunes},
		{"avatar_seed", t.avatarSeed, MaxShortTextRunes}, {"keyword_note", t.keyword, MaxKeywordInputRunes},
		{"expected_salary", t.expectedSalary, MaxShortTextRunes}, {"description", t.description, MaxLongTextRunes},
		{"company_overview", t.overview, MaxLongTextRunes}, {"interview_notes", t.interviewNotes, MaxLongTextRunes},
		{"reasons_to_change", t.reasons, MaxLongTextRunes}, {"experience_notes", t.experience, MaxLongTextRunes},
	}
}

// validateJobExtras checks the links, lists, and salary bounds shared by job creates and updates.
func validateJobExtras(postURL, applicationURL, domain, periodID *string, interviewers []models.Interviewer,
	technologyIDs []string, minSalary, maxSalary *int64) error {
	return firstValidationError(
		checkWebURL("job_post_url", postURL), checkWebURL("application_url", applicationURL),
		checkDomain("company_domain", domain), checkOptionalID("search_period_id", periodID),
		checkInterviewers("interviewers", interviewers), checkIDList("technology_ids", technologyIDs, MaxTechnologyIDs),
		checkSalaryBound("salary_min", minSalary), checkSalaryBound("salary_max", maxSalary),
	)
}

// validateCreateJobInput refuses over-long text, control characters, unsafe links, and oversized lists.
func validateCreateJobInput(in models.CreateJobInput) error {
	texts := jobTexts{
		company: &in.CompanyName, position: &in.PositionTitle, currency: in.SalaryCurrency,
		recruiterName: in.RecruiterName, recruiterAgency: in.RecruiterAgency, recruiterTel: in.RecruiterContact,
		avatarSeed: in.AvatarSeed, keyword: in.KeywordNote, expectedSalary: in.ExpectedSalary,
		description: in.Description, overview: in.CompanyOverview, interviewNotes: in.InterviewNotes,
		reasons: in.ReasonsToChange, experience: in.ExperienceNotes,
	}
	return firstValidationError(checkTexts(texts.rules()...),
		validateJobExtras(in.JobPostURL, in.ApplicationURL, in.CompanyDomain, in.SearchPeriodID,
			in.Interviewers, in.TechnologyIDs, in.SalaryMin, in.SalaryMax))
}

// validateUpdateJobInput applies the create limits to the fields an update carries.
func validateUpdateJobInput(in models.UpdateJobInput) error {
	texts := jobTexts{
		company: in.CompanyName, position: in.PositionTitle, currency: in.SalaryCurrency,
		recruiterName: in.RecruiterName, recruiterAgency: in.RecruiterAgency, recruiterTel: in.RecruiterContact,
		avatarSeed: in.AvatarSeed, keyword: in.KeywordNote, expectedSalary: in.ExpectedSalary,
		description: in.Description, overview: in.CompanyOverview, interviewNotes: in.InterviewNotes,
		reasons: in.ReasonsToChange, experience: in.ExperienceNotes,
	}
	return firstValidationError(checkTexts(texts.rules()...),
		validateJobExtras(in.JobPostURL, in.ApplicationURL, in.CompanyDomain, in.SearchPeriodID,
			in.Interviewers, in.TechnologyIDs, in.SalaryMin, in.SalaryMax))
}

// stageTexts points at the free-text fields of a stage request.
type stageTexts struct {
	title, description, notes, meetingTime       *string
	recruiterName, recruiterAgency, recruiterTel *string
}

func (t stageTexts) rules() []textRule {
	return []textRule{
		{"custom_title", t.title, MaxShortTextRunes}, {"description", t.description, MaxLongTextRunes},
		{"notes", t.notes, MaxLongTextRunes}, {"meeting_time", t.meetingTime, MaxShortTextRunes},
		{"recruiter_name", t.recruiterName, MaxShortTextRunes}, {"recruiter_agency", t.recruiterAgency, MaxShortTextRunes},
		{"recruiter_contact", t.recruiterTel, MaxShortTextRunes},
	}
}

// validateCreateStageText checks a new stage's identifier, text, and interviewers.
func validateCreateStageText(in models.CreateStageInput) error {
	texts := stageTexts{title: in.CustomTitle, description: in.Description, notes: in.Notes,
		recruiterName: in.RecruiterName, recruiterAgency: in.RecruiterAgency, recruiterTel: in.RecruiterContact}
	return firstValidationError(ValidateID("job_id", in.JobID), checkTexts(texts.rules()...),
		checkInterviewers("interviewers", in.Interviewers))
}

// validateUpdateStageText checks the text, link, and interviewers an update carries.
func validateUpdateStageText(in models.UpdateStageInput) error {
	texts := stageTexts{title: in.CustomTitle, description: in.Description, notes: in.Notes, meetingTime: in.MeetingTime,
		recruiterName: in.RecruiterName, recruiterAgency: in.RecruiterAgency, recruiterTel: in.RecruiterContact}
	return firstValidationError(checkTexts(texts.rules()...), checkWebURL("meeting_url", in.MeetingURL),
		checkInterviewers("interviewers", in.Interviewers))
}

// validateScheduleText checks the text and link of a meeting schedule.
func validateScheduleText(in models.ScheduleMeetingInput) error {
	texts := stageTexts{notes: in.Notes, meetingTime: &in.MeetingTime}
	return firstValidationError(checkTexts(texts.rules()...), checkWebURL("meeting_url", in.MeetingURL))
}

// validateQuestionTexts checks a question's text and answer notes.
func validateQuestionTexts(question, answerNotes *string) error {
	return checkTexts(textRule{"question", question, MaxLongTextRunes}, textRule{"answer_notes", answerNotes, MaxLongTextRunes})
}

// validateReorder checks the owner identifier and the identifier list of a reorder request.
func validateReorder(ownerField, ownerID string, ids []string) error {
	if ownerField != "" {
		if err := ValidateID(ownerField, ownerID); err != nil {
			return err
		}
	}
	return checkIDList("ids", ids, MaxReorderIDs)
}

// trimmedRunes returns the first limit runes of value, cut at a character boundary.
func trimmedRunes(value string, limit int) string {
	if len(value) <= limit {
		return value
	}
	runes := []rune(value)
	if len(runes) <= limit {
		return value
	}
	return strings.TrimSpace(string(runes[:limit]))
}
