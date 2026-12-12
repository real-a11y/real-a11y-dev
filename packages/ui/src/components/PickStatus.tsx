import type { PickNotice } from "../hooks/usePickIntoList.js";

/**
 * What a pick in the TAB view or the role-filter list did when it couldn't
 * just select the picked row. The region stays mounted, empty, so a notice is
 * announced when it arrives; the key re-announces a repeated one.
 */
export function PickStatus({ notice }: { notice: PickNotice | null }) {
  return (
    <div class="sn-pick-status" role="status">
      {notice && (
        <p key={notice.key} class="sn-pick-notice">
          {notice.text}
        </p>
      )}
    </div>
  );
}
