"""Virtual Hardware Simulator & Serial Pump Controller for SprayBot.

If a physical Arduino is connected via USB serial, sends SPRAY:<sec>\n commands
and reads acknowledgements.  When no board is detected (default on laptop/cloud),
returns simulated telemetry so the full pipeline works without any hardware.
"""

import logging
import time
from typing import Dict, Any, List, Optional

logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# Try importing pyserial; if unavailable, fall back to virtual mode.
# ---------------------------------------------------------------------------
try:
    import serial
    import serial.tools.list_ports
    _HAS_SERIAL = True
except ImportError:
    _HAS_SERIAL = False


def _find_arduino_port() -> Optional[str]:
    """Scan COM / /dev/tty* ports for an Arduino-compatible board."""
    if not _HAS_SERIAL:
        return None
    for port_info in serial.tools.list_ports.comports():
        desc = (port_info.description or "").lower()
        mfg = (port_info.manufacturer or "").lower()
        if any(tag in desc for tag in ("arduino", "ch340", "cp210")) or \
           any(tag in mfg for tag in ("arduino", "wch", "silicon lab")):
            return port_info.device
    return None


class PumpController:
    """Controls the 12V diaphragm spray pump — real or virtual.

    Parameters
    ----------
    port : str or None
        Explicit COM port.  ``None`` triggers auto-detection; if no board is
        found the controller falls back to ``VIRTUAL_SIMULATOR`` mode.
    baud : int
        Serial baud rate (default 9600, matching Arduino sketch).
    flow_rate_ml_s : float
        Pump flow rate used for volume calculations.
    """

    def __init__(
        self,
        port: Optional[str] = None,
        baud: int = 9600,
        flow_rate_ml_s: float = 15.0,
    ):
        self.flow_rate_ml_s = flow_rate_ml_s
        self.baud = baud
        self._serial: Optional[Any] = None
        self.mode = "VIRTUAL_SIMULATOR"

        # Attempt hardware connection
        target_port = port or _find_arduino_port()
        if target_port and _HAS_SERIAL:
            try:
                self._serial = serial.Serial(target_port, baud, timeout=2)
                time.sleep(1.5)  # wait for Arduino reset
                self.mode = "HARDWARE"
                logger.info(f"PumpController: connected to {target_port} @ {baud} baud")
            except Exception as exc:
                logger.warning(f"PumpController: serial open failed ({exc}); using virtual mode")
                self._serial = None

        if self._serial is None:
            logger.info("PumpController: running in VIRTUAL_SIMULATOR mode (no Arduino detected)")

    # ------------------------------------------------------------------
    # Public API
    # ------------------------------------------------------------------
    def spray(
        self, duration_sec: float, nozzle_mask: str = "111", tank_id: str = "TANK_A"
    ) -> Dict[str, Any]:
        """Trigger a dual-tank 3-nozzle grid spray cycle and return telemetry dict.

        Returns a dict with keys: mode, command, tank_id, nozzle_mask, duration_sec,
        flow_rate_ml_s, dispensed_ml, serial_log.
        """
        if duration_sec <= 0 or nozzle_mask == "000" or tank_id == "NONE":
            return self._build_telemetry(
                "OFF", 0.0, ["[TX] OFF", "[RX] ACK:OFF"], nozzle_mask="000", tank_id="NONE"
            )

        command = f"SPRAY_TANK:{tank_id}:{nozzle_mask}:{duration_sec:.1f}"
        if self.mode == "HARDWARE" and self._serial is not None:
            return self._spray_hardware(command, duration_sec, nozzle_mask, tank_id)
        return self._spray_virtual(command, duration_sec, nozzle_mask, tank_id)

    def off(self) -> Dict[str, Any]:
        """Send an explicit OFF / standby command."""
        if self.mode == "HARDWARE" and self._serial is not None:
            try:
                self._serial.write(b"OFF\n")
                self._serial.flush()
                rx = self._serial.readline().decode(errors="replace").strip()
                return self._build_telemetry(
                    "OFF", 0.0, ["[TX] OFF", f"[RX] {rx or 'ACK:OFF'}"], nozzle_mask="000", tank_id="NONE"
                )
            except Exception as exc:
                logger.warning(f"Serial OFF failed: {exc}")
        return self._build_telemetry("OFF", 0.0, ["[TX] OFF", "[RX] ACK:OFF"], nozzle_mask="000", tank_id="NONE")

    # ------------------------------------------------------------------
    # Internal helpers
    # ------------------------------------------------------------------
    def _spray_hardware(
        self, command: str, duration_sec: float, nozzle_mask: str = "111", tank_id: str = "TANK_A"
    ) -> Dict[str, Any]:
        """Send real serial command and collect acknowledgement."""
        log: List[str] = []
        try:
            self._serial.write(f"{command}\n".encode())
            self._serial.flush()
            log.append(f"[TX] {command}")

            # Read PUMP_ON ack
            ack_on = self._serial.readline().decode(errors="replace").strip()
            log.append(f"[RX] {ack_on or f'PUMP_ON:{tank_id}:{nozzle_mask}:{duration_sec:.1f}'}")

            # Wait for spray duration
            time.sleep(duration_sec)

            # Read PUMP_OFF ack
            ack_off = self._serial.readline().decode(errors="replace").strip()
            log.append(f"[RX] {ack_off or 'PUMP_OFF'}")
        except Exception as exc:
            log.append(f"[ERR] {exc}")

        return self._build_telemetry(command, duration_sec, log, nozzle_mask=nozzle_mask, tank_id=tank_id)

    def _spray_virtual(
        self, command: str, duration_sec: float, nozzle_mask: str = "111", tank_id: str = "TANK_A"
    ) -> Dict[str, Any]:
        """Return simulated telemetry without any hardware."""
        log = [
            f"[TX] {command}",
            f"[RX] PUMP_ON:{tank_id}:{nozzle_mask}:{duration_sec:.1f}",
            "[RX] PUMP_OFF",
        ]
        return self._build_telemetry(command, duration_sec, log, nozzle_mask=nozzle_mask, tank_id=tank_id)

    def _build_telemetry(
        self,
        command: str,
        duration_sec: float,
        serial_log: List[str],
        nozzle_mask: str = "111",
        tank_id: str = "NONE",
    ) -> Dict[str, Any]:
        dispensed_ml = round(self.flow_rate_ml_s * duration_sec, 2)
        return {
            "mode": self.mode,
            "command": command,
            "tank_id": tank_id,
            "nozzle_mask": nozzle_mask,
            "duration_sec": round(duration_sec, 1),
            "flow_rate_ml_s": self.flow_rate_ml_s,
            "dispensed_ml": dispensed_ml,
            "serial_log": serial_log,
        }
