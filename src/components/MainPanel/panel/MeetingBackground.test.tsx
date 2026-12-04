import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import '../../../locales';
import { useWordList } from '../../../lib/words/list';
import { meetingSupportsBackground } from '../../../lib/words/meetingBackgroundSupport';
import { MeetingBackground } from './MeetingBackground';

vi.mock('../../../lib/plan/fromStores', () => ({ usePlan: () => ({ state: 'loading' }) }));
vi.mock('../../../lib/words/meetingBackgroundSupport', () => ({ meetingSupportsBackground: vi.fn() }));
afterEach(() => { cleanup(); useWordList.getState().setBackground(''); });

it('only offers the meeting draft with a supported plan, and updates it while typing', () => {
  vi.mocked(meetingSupportsBackground).mockReturnValue(false);
  const panel = render(<MeetingBackground />);
  expect(panel.container.querySelector('textarea')).toBeNull();
  vi.mocked(meetingSupportsBackground).mockReturnValue(true);
  panel.rerender(<MeetingBackground />);
  expect(panel.container.querySelector('details')).not.toHaveAttribute('open');
  fireEvent.click(screen.getByText('Session background'));
  fireEvent.change(screen.getByLabelText('Session background'), { target: { value: 'This meeting only' } });
  expect(useWordList.getState().background).toBe('This meeting only');
});
