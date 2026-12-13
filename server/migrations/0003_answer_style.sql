ALTER TABLE collections ADD COLUMN answer_style TEXT NOT NULL DEFAULT 'multiple_choice' CHECK(answer_style IN ('multiple_choice', 'typed'));
ALTER TABLE reviews ADD COLUMN answer_style TEXT NOT NULL DEFAULT 'multiple_choice' CHECK(answer_style IN ('multiple_choice', 'typed'));
