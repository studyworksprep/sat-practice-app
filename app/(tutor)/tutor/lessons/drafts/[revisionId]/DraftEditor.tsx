'use client';

import { useState } from 'react';
import dynamic from 'next/dynamic';
import { createDraftSession } from '@/lib/lesson/draft-session';
import { useConfirm } from '@/lib/ui/ConfirmDialog';
import { LessonBuilder, SubmitSection, type LessonBuilderProps } from './LessonBuilder';
import {
  addRevisionTopic, removeRevisionTopic, addRevisionTechnique, removeRevisionTechnique,
  deleteRevision, saveRevisionBlocks, saveRevisionDraft, submitRevisionFromBuilder, updateRevisionMetadata,
} from './actions';

const EditorClient = dynamic(() => import('@/app/(admin)/admin/lessons/[lessonId]/EditorClient')
  .then((module) => module.EditorClient));

type Props = Omit<LessonBuilderProps, 'revision' | 'actions'> & {
  revision: LessonBuilderProps['revision'] & {
    updated_at: string;
    kind: string;
    foundation_sequence: number | null;
  };
  advanced: boolean;
};

export function DraftEditor({ revision, advanced, ...props }: Props) {
  // The advanced editor saves metadata separately. Both forms and
  // coverage edits must share the same version throughout this tab.
  const [protect] = useState(() => createDraftSession(revision.updated_at, props.initialBlocks.length));
  const [confirm, dialog] = useConfirm();
  const clear = () => confirm({
    title: 'Remove all saved blocks?',
    body: 'Saving will leave this lesson draft empty. Your published lesson will stay unchanged.',
    confirmLabel: 'Remove all blocks',
    tone: 'danger',
  });
  const coverage = {
    addTopic: protect(addRevisionTopic),
    removeTopic: protect(removeRevisionTopic),
    addTechnique: protect(addRevisionTechnique),
    removeTechnique: protect(removeRevisionTechnique),
  };
  const submit = protect(submitRevisionFromBuilder);
  const remove = protect(deleteRevision);

  return (
    <>
      {dialog}
      {advanced ? (
        <>
          <EditorClient
            {...props}
            lesson={{ ...revision, status: 'draft', visibility: 'private' }}
            revisionMode
            actions={{
              ...coverage,
              updateMetadata: protect(updateRevisionMetadata),
              saveBlocks: protect(saveRevisionBlocks, clear),
              deleteLesson: remove,
            }}
          />
          <SubmitSection
            revisionId={revision.id}
            summary={revision.change_summary ?? ''}
            action={submit}
            blocked={null}
            advanced
          />
        </>
      ) : (
        <LessonBuilder
          {...props}
          revision={revision}
          actions={{ ...coverage, saveDraft: protect(saveRevisionDraft, clear), submit, deleteDraft: remove }}
        />
      )}
    </>
  );
}
