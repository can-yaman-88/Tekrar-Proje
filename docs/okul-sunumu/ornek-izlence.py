"""Builds ornek-izlence.pdf: a made-up course syllabus for the school demo.

    python3 docs/okul-sunumu/ornek-izlence.py   (needs: pip install reportlab)

The course, the instructor and the dates are fictional.
"""
from pathlib import Path

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.lib.units import cm
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

OUT = Path(__file__).with_name("ornek-izlence.pdf")

WEEKS = [
    (1, "Sep 21", "Introduction; fluid properties, viscosity"),
    (2, "Sep 28", "Fluid statics: pressure distribution, manometers"),
    (3, "Oct 5", "Hydrostatic forces on plane and curved surfaces; buoyancy"),
    (4, "Oct 12", "Fluid kinematics: velocity field, streamlines"),
    (5, "Oct 19", "Reynolds transport theorem; conservation of mass"),
    (6, "Oct 26", "Linear momentum equation for control volumes"),
    (7, "Nov 2", "Bernoulli equation and its limits"),
    (8, "Nov 9", "Energy equation; review"),
    (9, "Nov 16", "Dimensional analysis and similitude"),
    (10, "Nov 23", "Internal flow: laminar and turbulent pipe flow"),
    (11, "Nov 30", "Major and minor losses; Moody chart"),
    (12, "Dec 7", "Pipe networks and pumps"),
    (13, "Dec 14", "External flow: boundary layers, drag and lift"),
    (14, "Dec 21", "Review for the final exam"),
]

ASSESSMENT = [
    ("Quiz 1", "October 15, 2026", "5%"),
    ("Midterm exam", "November 12, 2026, 18:00", "30%"),
    ("Quiz 2", "December 10, 2026", "5%"),
    ("Homework (5 sets)", "Due every second Friday", "20%"),
    ("Final exam", "January 8, 2027, 13:00", "40%"),
]


def main() -> None:
    styles = getSampleStyleSheet()
    body = styles["BodyText"]
    story = [
        Paragraph("ME 250 Fluid Mechanics - Fall 2026", styles["Title"]),
        Paragraph("Sample syllabus for a Rondelet demo. The course, the instructor and the dates are fictional.",
                  styles["Italic"]),
        Spacer(1, 0.4 * cm),
        Paragraph("<b>Instructor:</b> Dr. Demo Instructor &nbsp; <b>Credits:</b> 3 &nbsp; "
                  "<b>Lectures:</b> Tuesday 13:40-15:30, Friday 09:40-10:30", body),
        Paragraph("<b>Textbook:</b> Any standard fluid mechanics textbook.", body),
        Spacer(1, 0.4 * cm),
        Paragraph("Course description", styles["Heading2"]),
        Paragraph("Properties of fluids, fluid statics, control-volume analysis of mass, momentum and "
                  "energy, dimensional analysis, internal and external flows.", body),
        Paragraph("Weekly schedule", styles["Heading2"]),
    ]
    week_table = Table([["Week", "Date", "Topic"]] + [[str(w), d, t] for w, d, t in WEEKS],
                       colWidths=[1.6 * cm, 2.2 * cm, 12.5 * cm])
    exam_table = Table([["Assessment", "Date", "Weight"]] + [list(r) for r in ASSESSMENT],
                       colWidths=[5 * cm, 8 * cm, 3.3 * cm])
    for table in (week_table, exam_table):
        table.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#3451D1")),
            ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
            ("GRID", (0, 0), (-1, -1), 0.4, colors.grey),
            ("FONTSIZE", (0, 0), (-1, -1), 9),
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ]))
    story += [
        week_table,
        Paragraph("Assessment", styles["Heading2"]),
        exam_table,
        Spacer(1, 0.3 * cm),
        Paragraph("The midterm covers weeks 1-8. The final exam is comprehensive and covers weeks 1-14.", body),
    ]
    SimpleDocTemplate(str(OUT), pagesize=A4, title="ME 250 Fluid Mechanics - sample syllabus",
                      author="Rondelet demo", leftMargin=2 * cm, rightMargin=2 * cm).build(story)


if __name__ == "__main__":
    main()
