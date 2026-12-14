import { readWorkflowArtifactVersionMetadata } from './workflow-artifact-version';

describe('readWorkflowArtifactVersionMetadata', () => {
  it('exposes only a valid parent ID and positive version from JSON metadata', () => {
    expect(
      readWorkflowArtifactVersionMetadata(
        JSON.stringify({
          parentArtifactId: 'artifact-parent',
          version: 3,
          secret: 'not exposed',
        }),
      ),
    ).toEqual({ parentArtifactId: 'artifact-parent', version: 3 });
  });

  it('does not expose malformed or invalid metadata values', () => {
    expect(readWorkflowArtifactVersionMetadata('{invalid')).toEqual({});
    expect(
      readWorkflowArtifactVersionMetadata({
        parentArtifactId: ' '.repeat(2),
        version: Number.POSITIVE_INFINITY,
      }),
    ).toEqual({});
    expect(readWorkflowArtifactVersionMetadata(null)).toEqual({});
  });
});
