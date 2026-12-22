import { useEffect, useState } from 'react';
import { isUsingDefaultPin } from '../api/auth';
import { Icon } from './icons/Icon';

// Shown on every tab for as long as the hub is still using the built-in PIN that
// anyone who has read the README knows. Not dismissible on purpose — the fix is a
// one-line change on the hub, and until it's made anyone on the network can log in.
export function DefaultPinBanner() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    void isUsingDefaultPin().then(setShow);
  }, []);
  if (!show) return null;
  return (
    <div className="security-banner" role="alert">
      <Icon name="alertTriangle" size={18} />
      <div>
        <strong>You're still using the default PIN.</strong> Anyone on your network can log in and control
        every screen. On the hub, put <code>SIGNAGE_PIN=your-new-pin</code> in <code>hub/.env</code> and
        restart it (see &ldquo;Login PIN&rdquo; in <code>hub/README.md</code>).
      </div>
    </div>
  );
}
