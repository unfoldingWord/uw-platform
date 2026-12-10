use super::{Geometry, Step, follow};

fn at(x: i32, y: i32, width: u32, height: u32) -> Geometry {
    Geometry {
        x,
        y,
        width,
        height,
        maximized: false,
        fullscreen: false,
    }
}

fn place(x: i32, y: i32, width: u32, height: u32) -> Step {
    Step::Place {
        x,
        y,
        width,
        height,
    }
}

#[test]
fn moves_the_window_to_the_place_and_size_of_the_one_it_replaces() {
    assert_eq!(
        follow(&at(40, 60, 1200, 800), &at(0, 0, 900, 600)),
        vec![place(40, 60, 1200, 800)]
    );
}

#[test]
fn maximizes_the_window_when_the_one_it_replaces_was_maximized() {
    let from = Geometry {
        maximized: true,
        ..at(0, 0, 1400, 881)
    };
    assert_eq!(
        follow(&from, &at(10, 10, 900, 600)),
        vec![Step::Maximized(true)]
    );
}

#[test]
fn goes_fullscreen_when_the_one_it_replaces_was_fullscreen() {
    let from = Geometry {
        fullscreen: true,
        ..at(0, 0, 1400, 900)
    };
    assert_eq!(
        follow(&from, &at(10, 10, 900, 600)),
        vec![Step::Fullscreen(true)]
    );
}

#[test]
fn leaves_fullscreen_and_maximized_before_taking_a_plain_place() {
    let to = Geometry {
        maximized: true,
        fullscreen: true,
        ..at(0, 0, 1400, 900)
    };
    assert_eq!(
        follow(&at(40, 60, 1200, 800), &to),
        vec![
            Step::Fullscreen(false),
            Step::Maximized(false),
            place(40, 60, 1200, 800)
        ]
    );
}

#[test]
fn does_nothing_to_a_window_already_in_the_same_state() {
    let both = Geometry {
        maximized: true,
        ..at(0, 0, 1400, 881)
    };
    assert_eq!(follow(&both, &both), Vec::new());
}
