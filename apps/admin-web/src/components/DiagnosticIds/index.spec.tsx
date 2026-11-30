import { fireEvent, render, screen } from '@testing-library/react';
import { DiagnosticIds } from './index';

describe('DiagnosticIds (O08.04)', () => {
  it('renders copyable correlation ids without sensitive payload', () => {
    render(
      <DiagnosticIds
        correlationId="corr_1"
        traceId="tr_1"
        denyReason="cross_tenant"
      />,
    );
    expect(screen.getByLabelText('诊断标识')).toBeInTheDocument();
    expect(screen.getByText(/corr_1/)).toBeInTheDocument();
    expect(screen.getByTestId('deny-reason')).toHaveTextContent('cross_tenant');
    fireEvent.click(screen.getByRole('button', { name: /关联 ID/ }));
  });
});
